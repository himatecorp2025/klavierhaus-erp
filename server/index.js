"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const compression = require("compression");
const cors = require("cors");
const { createCorsOptions } = require("./cors-policy");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
require("dotenv").config();

const { createTransactionalEmail } = require("./transactional-email");
const { createAccountActivationService } = require("./account-activation");
const { registerWebsiteContentRoutes } = require("./website-content");
const { registerWebsiteCatalogRoutes } = require("./website-catalog");
const { registerPianoBrandRoutes } = require("./website-brand-registry");
const { registerWebsitePresentationRoutes } = require("./website-site-presentation");
const { registerWebsitePlatformRoutes } = require("./website-platform");
const { createStripeSandbox } = require("./stripe-sandbox");
const {
  createBrandingUpload,
  createWebsiteImageUpload,
  createCustomerConversationUpload,
  createMasterDataImportUpload,
  inspectImageFile,
  uploadErrorHandler
} = require("./upload-middleware");
const { registerRound1CoreRoutes } = require("./round1-core");
const { createIntakeMediaUpload } = require("./intake-media-upload");
const { registerRound2WorkflowRoutes } = require("./round2-workflow");
const { registerRound3FinanceRoutes } = require("./round3-finance");
const { registerAdminUxV6Routes } = require("./admin-ux-v6");
const { registerArchiveCenterRoutes } = require("./archive-center");
const { registerWebsiteBackupResetRoutes } = require("./website-backup-reset");
const { registerWebsiteConversationRoutes } = require("./website-conversations");
const { registerNotificationCenterRoutes } = require("./notification-center");
const { createAutomationOutbox } = require("./automation-outbox");
const { createBackgroundTask } = require("./background-task");
const { createWorkshopPayments } = require("./workshop-payments");
const { createCustomerAutomation } = require("./customer-automation");
const { createInventoryService,registerInventoryRoutes } = require("./inventory");
const { registerPrivateAppointmentRoutes } = require("./private-appointments");
const { createServiceSuspension } = require("./service-suspension");
const { registerOperationsEnhancementRoutes } = require("./operations-enhancements");
const { createGoogleCalendarIntegration } = require("./google-calendar");
const { hydrateRuntimeSecrets, registerSystemIntegrationRoutes } = require("./system-integrations");

const app = express();
app.set("trust proxy", 1);
// The ERP is not a public search destination; published website media remains crawlable.
app.use((req,res,next)=>{
  const websiteImage = /^\/uploads\/website\/[a-z0-9._-]+\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(req.path);
  if(!websiteImage) res.setHeader("X-Robots-Tag","noindex, nofollow, noarchive");
  next();
});
app.get("/robots.txt",(_req,res)=>res.type("text/plain").send("User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /uploads/\nAllow: /uploads/website/\n"));

const PORT = Number(process.env.PORT || 3030);
const JWT_SECRET = String(process.env.JWT_SECRET || "");
if (JWT_SECRET.length < 32) throw new Error("JWT_SECRET is required and must be at least 32 characters long");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "db", "klavierhaus_v6.sqlite");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");
const WEBSITE_IMAGE_DIR = path.join(UPLOAD_DIR, "website");
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const ADMIN_INDEX_TEMPLATE = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
for (const directory of [path.dirname(DB_PATH),UPLOAD_DIR,WEBSITE_IMAGE_DIR]) fs.mkdirSync(directory,{recursive:true});

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("temp_store = MEMORY");
db.pragma("cache_size = -32768");
db.pragma("mmap_size = 134217728");
db.pragma("journal_size_limit = 67108864");
db.pragma("wal_autocheckpoint = 1000");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
db.pragma("optimize");
hydrateRuntimeSecrets(db, process.env);

const serviceSuspension = createServiceSuspension({ db });
const transactionalEmail = createTransactionalEmail(process.env);
const accountActivation = createAccountActivationService({ db, emailService: transactionalEmail });
let workshopPayments=null;
const stripeSandbox = createStripeSandbox({
  db,env:process.env,
  onCheckoutSessionEvent:async(eventType,session)=>{
    if(!workshopPayments)throw new Error("WORKSHOP_PAYMENT_HANDLER_NOT_READY");
    return workshopPayments.processCheckoutEvent(eventType,session);
  }
});

const brandingUpload = createBrandingUpload(UPLOAD_DIR);
const websiteImageUpload = createWebsiteImageUpload(WEBSITE_IMAGE_DIR);
const customerConversationUpload = createCustomerConversationUpload(UPLOAD_DIR);
const masterDataImportUpload = createMasterDataImportUpload();
const intakeMediaUpload = createIntakeMediaUpload(UPLOAD_DIR);

function newId(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
}
function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}
function validUserEmail(value) {
  return /^[^\s@]+@[^\s@]+$/.test(normalizeEmail(value));
}
function validContactEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));
}
function isSuperadmin(user) {
  return Boolean(user && (user.role === "SUPERADMIN" || Number(user.is_superadmin || 0) === 1));
}
function safeUser(row) {
  if (!row) return null;
  const superadmin = Number(row.is_superadmin || 0) === 1;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    contact_email: row.contact_email || "",
    role: superadmin ? "SUPERADMIN" : row.role,
    manager_scope: row.manager_scope || null,
    status: row.status,
    phone: row.phone || "",
    address: row.address || "",
    is_superadmin: superadmin ? 1 : 0,
    session_version: Number(row.session_version || 0),
    theme_preference: ["light","dark"].includes(row.theme_preference) ? row.theme_preference : "dark",
    language_preference: ["en","hu"].includes(row.language_preference) ? row.language_preference : "en",
    profile_image_url: row.profile_image_url || "",
    google_calendar_email: row.google_calendar_email || ""
  };
}
function auth(req,res,next) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({error:"AUTH_REQUIRED"});
  try {
    const decoded = jwt.verify(token,JWT_SECRET);
    const row = db.prepare("SELECT * FROM users WHERE id=? AND status='Active'").get(decoded.id);
    if (!row || Number(decoded.session_version||0)!==Number(row.session_version||0)) return res.status(401).json({error:"SESSION_REVOKED"});
    req.user = safeUser(row);
    if (serviceSuspension.isSuspended() && !isSuperadmin(req.user)) return res.status(423).json({error:"SERVICE_SUSPENDED"});
    next();
  } catch (_error) {
    res.status(401).json({error:"INVALID_TOKEN"});
  }
}
function permit(...roles) {
  return (req,res,next) => {
    if (isSuperadmin(req.user) || roles.includes(req.user?.role)) return next();
    res.status(403).json({error:"PERMISSION_DENIED"});
  };
}
function requireSuperadmin(req,res,next) {
  if (isSuperadmin(req.user)) return next();
  res.status(403).json({error:"SUPERADMIN_REQUIRED"});
}
let notificationCenter=null;
function audit(req,action,module,recordId,oldValue=null,newValue=null,success=1,details="") {
  try {
    db.prepare(`INSERT INTO audit_log(id,user_id,user_name,user_role,action,module,record_id,old_value,new_value,success,details,audit_type)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'TECHNICAL')`).run(
        newId("AUD"),req?.user?.id||"",req?.user?.name||"",req?.user?.role||"",String(action||""),String(module||""),String(recordId||""),
        oldValue==null?null:JSON.stringify(oldValue),newValue==null?null:JSON.stringify(newValue),success?1:0,String(details||"")
      );
  } catch (error) {
    console.warn("[AUDIT]",error.message);
  }
  try{notificationCenter?.fromAudit({action,module,recordId,oldValue,newValue,user:req?.user||null,success:Boolean(success)});}catch(error){console.warn("[NOTIFICATION-AUDIT]",error.message);}
}
function setting(key,fallback="") {
  return db.prepare("SELECT setting_value FROM app_settings WHERE setting_key=?").get(key)?.setting_value ?? fallback;
}
function setSetting(key,value,user="SYSTEM") {
  db.prepare(`INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(key,String(value??""),user);
}
const BRANDING_SETTING_KEYS=Object.freeze([
  "company_name","short_name","logo_url","erp_logo_dark_url","erp_logo_light_url",
  "login_logo_url","favicon_url","app_icon_url","login_background_url","branding_version"
]);
const brandingSettingsStatement=db.prepare(`SELECT setting_key,setting_value FROM app_settings
  WHERE setting_key IN (${BRANDING_SETTING_KEYS.map(()=>"?").join(",")})`);
function websiteDesignFavicon() {
  try {
    const raw=db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_design_settings'").get()?.setting_value;
    const parsed=JSON.parse(raw||"{}"),url=String(parsed?.favicon_url||"").trim();
    return /^(?:https?:\/\/|\/)\S{1,1000}$/i.test(url)?url:"";
  } catch (_error) { return ""; }
}
function getBranding() {
  const values=Object.fromEntries(brandingSettingsStatement.all(...BRANDING_SETTING_KEYS).map(row=>[row.setting_key,row.setting_value]));
  const legacyLogo=values.logo_url||"/icons/icon-512.png";
  const sharedFavicon=websiteDesignFavicon()||values.favicon_url||"/icons/icon-192.png";
  return {
    company_name:values.company_name||"Klavierhaus",
    short_name:values.short_name||"KH System",
    logo_url:legacyLogo,
    erp_logo_dark_url:values.erp_logo_dark_url||legacyLogo,
    erp_logo_light_url:values.erp_logo_light_url||legacyLogo,
    login_logo_url:values.login_logo_url||legacyLogo,
    favicon_url:sharedFavicon,
    app_icon_url:values.app_icon_url||"/icons/icon-512.png",
    login_background_url:values.login_background_url||"",
    branding_version:values.branding_version||"1"
  };
}
function bumpBranding(user){setSetting("branding_version",String(Date.now()),user||"SYSTEM");}
function brandingAssetUrl(url,version){
  const value=String(url||"").trim();if(!value)return "";
  return `${value}${value.includes("?")?"&":"?"}v=${encodeURIComponent(version||"1")}`;
}
function htmlAttribute(value){
  return String(value??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
}
function htmlText(value){return htmlAttribute(value);}
function renderAdminIndex(){
  const branding=getBranding(),service=serviceSuspension.status(),version=branding.branding_version||"1";
  const loginLogo=brandingAssetUrl(branding.login_logo_url||branding.erp_logo_dark_url||branding.logo_url,version);
  const darkLogo=brandingAssetUrl(branding.erp_logo_dark_url||branding.logo_url,version);
  const favicon=brandingAssetUrl(branding.favicon_url,version);
  const touchIcon=brandingAssetUrl(branding.app_icon_url,version);
  const background=brandingAssetUrl(branding.login_background_url,version);
  let html=ADMIN_INDEX_TEMPLATE
    .replace("<title>Klavierhaus System</title>",`<title>${htmlText(branding.company_name||"Klavierhaus")} System</title>`)
    .replace(/<link id="appFavicon" rel="icon" href="[^"]*">/,`<link id="appFavicon" rel="icon" href="${htmlAttribute(favicon)}">`)
    .replace(/<link id="appTouchIcon" rel="apple-touch-icon" href="[^"]*">/,`<link id="appTouchIcon" rel="apple-touch-icon" href="${htmlAttribute(touchIcon)}">`)
    .replace(/<img id="loginBrandLogo" src="[^"]*" alt="">/,`<img id="loginBrandLogo" src="${htmlAttribute(loginLogo)}" alt="" loading="eager" fetchpriority="high" decoding="sync">`)
    .replace(/<img id="headerBrandLogo" src="[^"]*" alt="">/,`<img id="headerBrandLogo" src="${htmlAttribute(darkLogo)}" alt="" decoding="async">`)
    .replace(/<img id="mobileBrandLogo" src="[^"]*" alt="">/,`<img id="mobileBrandLogo" src="${htmlAttribute(darkLogo)}" alt="" decoding="async">`);
  if(background){
    const cssValue=htmlAttribute(`url(${JSON.stringify(background)})`);
    html=html.replace('<main id="loginScreen" class="login-screen">',`<main id="loginScreen" class="login-screen has-custom-background" style="--login-background:${cssValue}">`);
  }
  const preload=[
    loginLogo?`<link rel="preload" as="image" href="${htmlAttribute(loginLogo)}" fetchpriority="high">`:"",
    background?`<link rel="preload" as="image" href="${htmlAttribute(background)}" fetchpriority="high">`:""
  ].filter(Boolean).join("\n  ");
  if(service.suspended){
    html=html.replace('id="serviceSuspensionNotice" class="service-suspension-notice hidden"','id="serviceSuspensionNotice" class="service-suspension-notice"');
  }
  const bootstrap=JSON.stringify(branding).replaceAll("<","\\u003c");
  const serviceBootstrap=JSON.stringify({suspended:service.suspended,status:service.status,updated_at:service.changed_at,version:service.version}).replaceAll("<","\\u003c");
  html=html.replace("</head>",`  ${preload}\n  <script id="khBrandingBootstrap" type="application/json">${bootstrap}</script>\n  <script id="khServiceBootstrap" type="application/json">${serviceBootstrap}</script>\n</head>`);
  return html;
}

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
app.use(cors(createCorsOptions(process.env)));
app.use(compression({threshold:1024}));

app.post("/api/webhooks/stripe",express.raw({type:"application/json",limit:"1mb"}),(req,res)=>stripeSandbox.handleWebhook(req,res));
app.post("/api/webhooks/resend",express.raw({type:"application/json",limit:"1mb"}),(req,res)=>{
  try {
    const payload=Buffer.isBuffer(req.body)?req.body.toString("utf8"):String(req.body||"");
    const event=transactionalEmail.verifyWebhook({
      payload,
      id:req.headers["svix-id"],
      timestamp:req.headers["svix-timestamp"],
      signature:req.headers["svix-signature"]
    });
    accountActivation.recordWebhook(event,String(req.headers["svix-id"]||""));
    res.json({received:true});
  } catch (error) {
    res.status(error?.code==="EMAIL_WEBHOOK_NOT_CONFIGURED"?503:400).json({error:error?.code==="EMAIL_WEBHOOK_NOT_CONFIGURED"?"EMAIL_WEBHOOK_NOT_CONFIGURED":"INVALID_EMAIL_WEBHOOK"});
  }
});

app.use(express.json({limit:"10mb"}));

app.get("/health",(_req,res)=>res.status(200).json({status:"ok",service:"klavierhaus-erp",architecture:"six-module-final-compliance"}));
app.get("/api/health",(_req,res)=>res.status(200).json({status:"ok"}));
app.get("/api/public/service-status",(_req,res)=>{
  res.setHeader("Cache-Control","no-store");
  res.json(serviceSuspension.publicStatus());
});
app.use("/api/public",(req,res,next)=>{
  if(!serviceSuspension.isSuspended())return next();
  if(["/service-status","/branding"].includes(req.path))return next();
  res.setHeader("Cache-Control","no-store");res.setHeader("Retry-After","3600");
  return res.status(503).json({error:"SITE_TEMPORARILY_UNAVAILABLE"});
});
app.get("/api/public/branding",(req,res)=>{
  const branding=getBranding(),etag=`"branding-${String(branding.branding_version||"1").replace(/[^A-Za-z0-9._-]/g,"")}"`;
  res.setHeader("Cache-Control","public, max-age=0, must-revalidate, stale-while-revalidate=300");
  res.setHeader("ETag",etag);
  if(String(req.headers["if-none-match"]||"")===etag)return res.status(304).end();
  res.json(branding);
});
app.get("/manifest.webmanifest",(_req,res)=>{
  const branding=getBranding(),version=encodeURIComponent(branding.branding_version);
  res.setHeader("Cache-Control","public, max-age=0, must-revalidate");
  res.type("application/manifest+json").send(JSON.stringify({
    name:branding.company_name,short_name:branding.short_name,start_url:"/",display:"standalone",
    background_color:"#0f1115",theme_color:"#0f1115",
    icons:[{src:`${branding.app_icon_url}${branding.app_icon_url.includes("?")?"&":"?"}v=${version}`,sizes:"192x192 512x512",type:/\.jpe?g(?:$|\?)/i.test(branding.app_icon_url)?"image/jpeg":"image/png",purpose:"any maskable"}]
  }));
});
app.get(["/","/index.html"],(_req,res)=>{
  res.setHeader("Cache-Control","no-cache, max-age=0, must-revalidate");
  res.type("html").send(renderAdminIndex());
});
app.use("/uploads",express.static(UPLOAD_DIR,{
  etag:true,lastModified:true,maxAge:"5m",
  setHeaders(res,filePath){
    const relative=path.relative(UPLOAD_DIR,filePath),base=path.basename(filePath);
    if(relative.startsWith(`branding-v6${path.sep}`)||/^branding-\d+/i.test(base))res.setHeader("Cache-Control","public, max-age=31536000, immutable");
  }
}));
app.use(express.static(PUBLIC_DIR,{
  etag:true,lastModified:true,maxAge:"5m",
  setHeaders(res,filePath){if(/(?:index\.html|service-worker\.js|app\.js|styles\.css|v6\.js|seo-center\.(?:js|css)|seo-keywords\.js|seo-pages\.js|seo-measurements\.js|seo-research\.js|seo-competitors\.js|seo-audit\.js|seo-runtime\.js|seo-reporting\.js)$/i.test(filePath))res.setHeader("Cache-Control","no-cache");}
}));

const LOGIN_WINDOW_MS=15*60*1000;
const LOGIN_IP_LIMIT=20;
const LOGIN_ACCOUNT_LIMIT=7;
const loginBuckets=new Map();
const dummyHash=bcrypt.hashSync("klavierhaus-invalid-login-placeholder",10);
function rateKey(req,email){return [`ip:${String(req.ip||"unknown")}`,`account:${normalizeEmail(email)||"unknown"}`];}
function blocked(key,limit){
  const now=Date.now(),row=loginBuckets.get(key);
  if(!row||now-row.started>=LOGIN_WINDOW_MS){loginBuckets.set(key,{started:now,count:0});return false;}
  return row.count>=limit;
}
function recordFailure(req,email){for(const [key,limit] of [[rateKey(req,email)[0],LOGIN_IP_LIMIT],[rateKey(req,email)[1],LOGIN_ACCOUNT_LIMIT]]){const row=loginBuckets.get(key)||{started:Date.now(),count:0};if(Date.now()-row.started>=LOGIN_WINDOW_MS){row.started=Date.now();row.count=0;}row.count+=1;loginBuckets.set(key,row);}}
function sessionFor(row){
  const user=safeUser(row);
  return {user,service_suspended:serviceSuspension.isSuspended(),token:jwt.sign({id:user.id,role:user.role,is_superadmin:user.is_superadmin,session_version:user.session_version},JWT_SECRET,{expiresIn:"30d"})};
}
function activationToken(row){
  const state=accountActivation.state(row.id);
  return jwt.sign({id:row.id,purpose:"ACCOUNT_ACTIVATION",activation_version:Number(state?.code_version||0)},JWT_SECRET,{expiresIn:"30m"});
}
function activationUser(token){
  const decoded=jwt.verify(String(token||""),JWT_SECRET);
  if(decoded?.purpose!=="ACCOUNT_ACTIVATION"||!decoded.id)throw new Error("INVALID_ACTIVATION_SESSION");
  const row=db.prepare("SELECT * FROM users WHERE id=? AND status='Active'").get(decoded.id);
  if(!row)throw new Error("INVALID_ACTIVATION_SESSION");
  return row;
}

app.post("/api/login",async(req,res)=>{
  const email=normalizeEmail(req.body?.email),password=String(req.body?.password||"");
  if(!email||!password)return res.status(400).json({error:"REQUIRED_FIELDS"});
  const [ipKey,accountKey]=rateKey(req,email);
  if(blocked(ipKey,LOGIN_IP_LIMIT)||blocked(accountKey,LOGIN_ACCOUNT_LIMIT))return res.status(429).json({error:"LOGIN_TEMPORARILY_UNAVAILABLE"});
  const matches=db.prepare("SELECT * FROM users WHERE lower(trim(email))=? AND status='Active' ORDER BY created_at,id").all(email);
  const row=matches.length===1?matches[0]:null;
  const valid=await new Promise(resolve=>bcrypt.compare(password,row?.password_hash||dummyHash,(_e,ok)=>resolve(Boolean(ok))));
  if(!row||!valid){recordFailure(req,email);audit({user:row?safeUser(row):null},"LOGIN_FAILED","authentication",row?.id||"",null,{email},0);return res.status(401).json({error:"INVALID_LOGIN"});}
  loginBuckets.delete(accountKey);
  if(serviceSuspension.isSuspended()&&Number(row.is_superadmin||0)!==1){
    audit({user:safeUser(row)},"LOGIN_BLOCKED","authentication",row.id,null,{reason:"SERVICE_SUSPENDED"},0);
    return res.status(423).json({error:"SERVICE_SUSPENDED"});
  }
  const activation=accountActivation.state(row.id);
  if(activation?.status==="PENDING"){
    if(!validContactEmail(row.contact_email))return res.status(409).json({error:"ACTIVATION_CONTACT_EMAIL_MISSING"});
    return res.json({activation_required:true,activation_token:activationToken(row),contact_email_masked:accountActivation.maskEmail(row.contact_email)});
  }
  const session=sessionFor(row);audit({user:session.user},"LOGIN","authentication",row.id,null,{email},1);res.json(session);
});

app.post("/api/account-activation/verify",(req,res)=>{
  try{
    const user=activationUser(req.body?.activation_token);
    if(serviceSuspension.isSuspended()&&Number(user.is_superadmin||0)!==1)return res.status(423).json({error:"SERVICE_SUSPENDED"});
    const result=accountActivation.verify(user.id,req.body?.activation_code);
    if(!result.ok)return res.status(result.error==="ACTIVATION_TEMPORARILY_LOCKED"?429:400).json({error:result.error,retry_after_seconds:result.retryAfterSeconds});
    res.json(sessionFor(user));
  }catch(_error){res.status(401).json({error:"INVALID_ACTIVATION_SESSION"});}
});
app.post("/api/account-activation/resend",async(req,res)=>{
  try{
    const user=activationUser(req.body?.activation_token);
    if(serviceSuspension.isSuspended()&&Number(user.is_superadmin||0)!==1)return res.status(423).json({error:"SERVICE_SUSPENDED"});
    const state=accountActivation.state(user.id);
    if(!state||state.status!=="PENDING")return res.status(409).json({error:"ACTIVATION_ALREADY_COMPLETED"});
    const issuance=accountActivation.issue(user.id),delivery=await accountActivation.deliver(user,issuance,"USER_RESEND");
    if(delivery.status!=="ACCEPTED")return res.status(502).json({error:delivery.error||"EMAIL_DELIVERY_FAILED"});
    res.json({ok:true,activation_token:activationToken(user),contact_email_masked:accountActivation.maskEmail(user.contact_email)});
  }catch(_error){res.status(401).json({error:"INVALID_ACTIVATION_SESSION"});}
});
app.post("/api/logout",auth,(req,res)=>{
  db.prepare("UPDATE users SET session_version=COALESCE(session_version,0)+1,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(req.user.id);
  res.json({ok:true});
});
app.get("/api/me",auth,(req,res)=>res.json(req.user));
app.get("/api/superadmin/service-suspension",auth,requireSuperadmin,(_req,res)=>{
  res.setHeader("Cache-Control","no-store");res.json(serviceSuspension.status());
});
app.put("/api/superadmin/service-suspension",auth,requireSuperadmin,(req,res)=>{
  const suspended=req.body?.suspended;
  if(typeof suspended!=="boolean")return res.status(400).json({error:"SERVICE_SUSPENSION_STATE_REQUIRED"});
  const confirmation=String(req.body?.confirmation||"").trim().toUpperCase(),expected=suspended?"SUSPEND":"RESTORE";
  if(confirmation!==expected)return res.status(400).json({error:"SERVICE_SUSPENSION_CONFIRMATION_REQUIRED"});
  const result=serviceSuspension.setState({
    suspended,actorId:req.user.id,actorName:req.user.name,
    invoiceReference:req.body?.invoice_reference||"",note:req.body?.note||""
  });
  if(result.changed)audit(req,suspended?"SUSPEND_SERVICE":"RESTORE_SERVICE","service_access","GLOBAL",result.before,result.after,1,suspended?"Service suspended for payment delinquency":"Service restored by Super Admin");
  res.setHeader("Cache-Control","no-store");res.json(result.after);
});
app.post("/api/auth/verify-session",auth,async(req,res)=>{
  const row=db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.user.id);
  const valid=row?.password_hash&&await new Promise(resolve=>bcrypt.compare(String(req.body?.password||""),row.password_hash,(_e,ok)=>resolve(Boolean(ok))));
  if(!valid)return res.status(401).json({error:"INVALID_PASSWORD"});
  res.setHeader("Cache-Control","no-store");res.json({ok:true,user:req.user});
});

app.get("/api/users",auth,permit("ADMIN","MANAGER","WORKER"),(_req,res)=>{
  res.json(db.prepare(`SELECT id,name,email,contact_email,google_calendar_email,role,manager_scope,status,phone,address,profile_image_url,created_at
    FROM users WHERE COALESCE(hidden_user,0)=0 ORDER BY CASE role WHEN 'ADMIN' THEN 0 WHEN 'MANAGER' THEN 1 ELSE 2 END,lower(name)`).all());
});
app.post("/api/users",auth,permit("ADMIN"),async(req,res)=>{
  const name=String(req.body?.name||"").trim(),email=normalizeEmail(req.body?.email),contactEmail=normalizeEmail(req.body?.contact_email),googleCalendarEmail=normalizeEmail(req.body?.google_calendar_email),password=String(req.body?.password||""),role=String(req.body?.role||"WORKER").toUpperCase();
  if(!name||!email||!contactEmail||!password)return res.status(400).json({error:"REQUIRED_FIELDS"});
  if(!validUserEmail(email)||!validContactEmail(contactEmail)||(googleCalendarEmail&&!validUserEmail(googleCalendarEmail)))return res.status(400).json({error:"INVALID_EMAIL"});
  if(password!==String(req.body?.password_confirmation||""))return res.status(400).json({error:"PASSWORD_CONFIRMATION_MISMATCH"});
  if(!["ADMIN","MANAGER","WORKER"].includes(role))return res.status(400).json({error:"INVALID_USER_ROLE"});
  if(db.prepare("SELECT 1 FROM users WHERE lower(trim(email))=? OR lower(trim(contact_email))=? OR (?<>'' AND lower(trim(google_calendar_email))=?)").get(email,contactEmail,googleCalendarEmail,googleCalendarEmail))return res.status(409).json({error:"USER_EMAIL_ALREADY_USED"});
  const id=newId("U"),hash=bcrypt.hashSync(password,10);
  db.prepare(`INSERT INTO users(id,name,email,contact_email,google_calendar_email,password_hash,role,status,phone,address,hidden_user,is_superadmin,session_version)
    VALUES(?,?,?,?,?,?,?, 'Active',?,?,0,0,0)`).run(id,name,email,contactEmail,googleCalendarEmail||null,hash,role,String(req.body?.phone||""),String(req.body?.address||""));
  const created=db.prepare("SELECT * FROM users WHERE id=?").get(id);
  const issuance=accountActivation.issue(id),delivery=await accountActivation.deliver(created,issuance,"INITIAL");
  audit(req,"CREATE","users",id,null,safeUser(created));if(googleCalendar?.status?.().connected)setImmediate(()=>googleCalendar.syncNow("STAFF_PROFILE_CREATED").catch(error=>console.warn("[STAFF-CALENDAR-SYNC]",error.message)));res.status(201).json({...safeUser(created),activation_status:"PENDING",activation_delivery_status:delivery.status});
});
app.put("/api/users/:id",auth,async(req,res)=>{
  const before=db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id);if(!before)return res.status(404).json({error:"USER_NOT_FOUND"});
  const self=req.user.id===before.id,admin=isSuperadmin(req.user)||req.user.role==="ADMIN";
  if(!self&&!admin)return res.status(403).json({error:"PERMISSION_DENIED"});
  if(Number(before.hidden_user||0)===1||Number(before.is_superadmin||0)===1)return res.status(403).json({error:"HIDDEN_OWNER_SELF_SERVICE_ONLY"});
  const name=String(req.body?.name??before.name).trim(),email=normalizeEmail(req.body?.email??before.email),contactEmail=normalizeEmail(req.body?.contact_email??before.contact_email),googleCalendarEmail=normalizeEmail(req.body?.google_calendar_email??before.google_calendar_email);
  const role=admin?String(req.body?.role??before.role).toUpperCase():before.role,status=admin?String(req.body?.status??before.status):before.status;
  if(!name||!validUserEmail(email)||(contactEmail&&!validContactEmail(contactEmail))||(googleCalendarEmail&&!validUserEmail(googleCalendarEmail)))return res.status(400).json({error:"INVALID_USER_DATA"});
  if(!["ADMIN","MANAGER","WORKER"].includes(role))return res.status(400).json({error:"INVALID_USER_ROLE"});
  const duplicate=db.prepare("SELECT id FROM users WHERE id<>? AND (lower(trim(email))=? OR lower(trim(contact_email))=? OR (?<>'' AND lower(trim(google_calendar_email))=?)) LIMIT 1").get(before.id,email,contactEmail||"",googleCalendarEmail,googleCalendarEmail);
  if(duplicate)return res.status(409).json({error:"USER_EMAIL_ALREADY_USED"});
  let passwordHash=before.password_hash;
  if(req.body?.password||req.body?.password_confirmation){
    if(String(req.body.password||"")!==String(req.body.password_confirmation||""))return res.status(400).json({error:"PASSWORD_CONFIRMATION_MISMATCH"});
    passwordHash=bcrypt.hashSync(String(req.body.password),10);
  }
  db.prepare(`UPDATE users SET name=?,email=?,contact_email=?,google_calendar_email=?,phone=?,address=?,role=?,status=?,password_hash=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .run(name,email,contactEmail||null,googleCalendarEmail||null,String(req.body?.phone ?? before.phone ?? ""),String(req.body?.address ?? before.address ?? ""),role,status,passwordHash,before.id);
  const after=db.prepare("SELECT * FROM users WHERE id=?").get(before.id);audit(req,"UPDATE","users",before.id,safeUser(before),safeUser(after));if(googleCalendar?.status?.().connected&&googleCalendarEmail!==normalizeEmail(before.google_calendar_email))setImmediate(()=>googleCalendar.syncNow("STAFF_PROFILE_UPDATED").catch(error=>console.warn("[STAFF-CALENDAR-SYNC]",error.message)));res.json(safeUser(after));
});
app.delete("/api/users/:id",auth,permit("ADMIN"),(req,res)=>{
  const row=db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id);if(!row)return res.status(404).json({error:"USER_NOT_FOUND"});
  if(String(row.id)===String(req.user.id))return res.status(409).json({error:"CANNOT_DELETE_SELF"});
  if(Number(row.hidden_user||0)===1||Number(row.is_superadmin||0)===1)return res.status(403).json({error:"HIDDEN_OWNER_PROTECTED"});
  if(row.role==="ADMIN"){
    const adminCount=Number(db.prepare("SELECT COUNT(*) count FROM users WHERE status='Active' AND role='ADMIN' AND COALESCE(hidden_user,0)=0").get().count||0);
    if(adminCount<=1)return res.status(409).json({error:"LAST_ADMIN_CANNOT_BE_DELETED"});
  }
  const before=safeUser(row);
  const deletedEmail=`deleted.${String(row.id).replace(/[^A-Za-z0-9_-]/g,"").slice(0,80)}.${Date.now()}@invalid.klavierhaus`;
  db.prepare(`UPDATE users SET status='Inactive',hidden_user=1,email=?,contact_email=NULL,session_version=COALESCE(session_version,0)+1,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .run(deletedEmail,row.id);
  audit(req,"DELETE","users",row.id,before,{soft_deleted:true});res.json({ok:true,soft_deleted:true});
});

app.get("/api/settings/branding",auth,permit("ADMIN"),(_req,res)=>res.json(getBranding()));
app.put("/api/settings/branding",auth,permit("ADMIN"),(req,res)=>{
  const before=getBranding(),company=String(req.body?.company_name||"").trim(),short=String(req.body?.short_name||"").trim();
  if(!company||!short)return res.status(400).json({error:"REQUIRED_FIELDS"});
  setSetting("company_name",company,req.user.name);setSetting("short_name",short,req.user.name);bumpBranding(req.user.name);
  const after=getBranding();audit(req,"UPDATE","branding","identity",before,after);res.json(after);
});
app.post("/api/settings/branding/logo",auth,permit("ADMIN"),brandingUpload.single("logo"),(req,res)=>{
  if(!req.file)return res.status(400).json({error:"INVALID_FILE_TYPE"});
  const details=inspectImageFile(req.file.path);
  if(!details||details.width<192||details.height<192){try{fs.unlinkSync(req.file.path);}catch(_e){}return res.status(400).json({error:"PWA_LOGO_REQUIREMENTS"});}
  const before=getBranding(),url=`/uploads/${path.basename(req.file.path)}`;setSetting("logo_url",url,req.user.name);setSetting("erp_logo_dark_url",url,req.user.name);bumpBranding(req.user.name);
  const after=getBranding();audit(req,"UPDATE","branding","logo",before,after);res.json(after);
});
app.post("/api/settings/branding/background",auth,permit("ADMIN"),brandingUpload.single("background"),(req,res)=>{
  if(!req.file)return res.status(400).json({error:"INVALID_FILE_TYPE"});
  const details=inspectImageFile(req.file.path);if(!details){try{fs.unlinkSync(req.file.path);}catch(_e){}return res.status(400).json({error:"INVALID_IMAGE"});}
  const before=getBranding();setSetting("login_background_url",`/uploads/${path.basename(req.file.path)}`,req.user.name);bumpBranding(req.user.name);
  const after=getBranding();audit(req,"UPDATE","branding","background",before,after);res.json(after);
});
app.post("/api/settings/branding/reset-logo",auth,permit("ADMIN"),(req,res)=>{setSetting("logo_url","/icons/icon-512.png",req.user.name);bumpBranding(req.user.name);res.json(getBranding());});
app.post("/api/settings/branding/reset-background",auth,permit("ADMIN"),(req,res)=>{setSetting("login_background_url","",req.user.name);bumpBranding(req.user.name);res.json(getBranding());});

notificationCenter=registerNotificationCenterRoutes({app,db,auth,permit,audit,env:process.env});
const googleCalendar=createGoogleCalendarIntegration({
  db,rid:(prefix)=>newId(prefix),env:process.env,
  createNotification:({recipientUserId,type,job,titleEn,titleHu,bodyEn,bodyHu})=>notificationCenter.emit({
    category:type||"GOOGLE_CALENDAR",entityType:job?.id?"JOB":"GOOGLE_CALENDAR",entityId:String(job?.id||type||"GOOGLE_CALENDAR"),
    titleEn,titleHu,bodyEn,bodyHu,actionUrl:"/?view=workshop",severity:/CONFLICT|CANCEL|REVIEW|CHANGED/.test(String(type||""))?"WARNING":"INFO",recipients:recipientUserId?[recipientUserId]:null
  })
});
registerSystemIntegrationRoutes({app,db,auth,requireSuperadmin,audit,googleCalendar,services:{transactionalEmail,stripeSandbox},env:process.env});
app.get('/api/google-calendar/status',auth,permit('ADMIN'),(_req,res)=>res.json(googleCalendar.status()));
app.get('/api/google-calendar/staff-status',auth,permit('ADMIN'),(_req,res)=>res.json(googleCalendar.staffCalendarStatuses()));
app.put('/api/google-calendar/staff/:id',auth,permit('ADMIN'),(req,res)=>{
  try{
    const before=googleCalendar.staffCalendarStatuses().find(row=>String(row.user_id)===req.params.id)||null;
    const after=googleCalendar.configureStaffCalendar(req.params.id,req.body||{});
    audit(req,'UPDATE','staff_calendar_sync',req.params.id,before,after);
    res.json(after);
  }catch(error){res.status(error.status||400).json({error:error.message});}
});
app.post('/api/google-calendar/staff/:id/verify',auth,permit('ADMIN'),async(req,res)=>{
  try{res.json(await googleCalendar.verifyStaffCalendar(req.params.id));}
  catch(error){res.status(error.status||400).json({error:error.message});}
});
app.get('/api/google-calendar/auth-url',auth,permit('ADMIN'),(req,res)=>{try{res.json({url:googleCalendar.createAuthUrl(req.user.id)});}catch(error){res.status(400).json({error:error.message});}});
app.get('/api/google-calendar/oauth/callback',async(req,res)=>{try{const state=String(req.query.state||'');if(googleCalendar.isTestState(state)){await googleCalendar.handleTestOAuthCallback(String(req.query.code||''),state);return res.redirect('/?view=system_integrations&googleCalendarTest=authorized');}if(googleCalendar.isWriteState(state)){await googleCalendar.handleWriteOAuthCallback(String(req.query.code||''),state);return res.redirect('/?view=system_integrations&googleCalendarWrite=authorized');}await googleCalendar.handleOAuthCallback(String(req.query.code||''),state);res.redirect('/?view=system_integrations&googleCalendar=connected');}catch(error){console.warn('[GOOGLE-CALENDAR-OAUTH]',error.message);res.redirect(`/?view=system_integrations&googleCalendar=error&reason=${encodeURIComponent(error.message)}`);}});
app.post('/api/google-calendar/sync',auth,permit('ADMIN'),async(_req,res)=>{try{res.json(await googleCalendar.syncNow('MANUAL'));}catch(error){res.status(502).json({error:error.message});}});
app.get('/api/google-calendar/write-status',auth,permit('ADMIN'),(_req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.json({...googleCalendar.writeStatus(),outbound_errors:googleCalendar.outboundErrors()});
});
app.put('/api/google-calendar/write-config',auth,permit('ADMIN'),(req,res)=>{
  try{
    const before=googleCalendar.writeStatus();
    const after=googleCalendar.configureWrite(req.body||{});
    audit(req,'UPDATE','google_calendar_write_connections','master',before,after);
    res.json(after);
  }catch(error){res.status(error.status||400).json({error:error.message});}
});
app.get('/api/google-calendar/write-auth-url',auth,permit('ADMIN'),(req,res)=>{
  try{res.json({url:googleCalendar.createWriteAuthUrl(req.user.id)});}
  catch(error){res.status(error.status||400).json({error:error.message});}
});
app.post('/api/google-calendar/write-verify',auth,permit('ADMIN'),async(req,res)=>{
  try{res.json(await googleCalendar.verifyWriteTarget(req.body?.calendar_id));}
  catch(error){res.status(error.status||400).json({error:error.message});}
});
app.post('/api/google-calendar/write-sync',auth,permit('ADMIN'),async(_req,res)=>{
  try{res.json(await googleCalendar.syncOutbound());}
  catch(error){res.status(error.status||400).json({error:error.message});}
});
app.post('/api/google-calendar/write-conflict/resolve',auth,permit('ADMIN'),async(req,res)=>{
  try{
    const before=googleCalendar.outboundErrors(100).find(row=>
      row.source_type===req.body?.source_type&&
      String(row.source_id)===String(req.body?.source_id||'')&&
      row.calendar_id===req.body?.calendar_id)||null;
    const outcome=await googleCalendar.resolveConflict(req.body||{});
    audit(req,'RESOLVE','calendar_outbound_links',
      [req.body?.source_type,req.body?.source_id,req.body?.calendar_id].join('/'),before,outcome);
    res.json(outcome);
  }catch(error){res.status(error.status||409).json({error:error.message});}
});
app.delete('/api/google-calendar/disconnect',auth,permit('ADMIN'),async(_req,res)=>{try{res.json(await googleCalendar.disconnect());}catch(error){res.status(400).json({error:error.message});}});
app.post('/api/google-calendar/webhook',(req,res)=>{if(!googleCalendar.handleWebhook(req.headers))return res.status(403).json({error:'INVALID_GOOGLE_CHANNEL'});res.status(204).end();});
app.post('/api/google-calendar/events/:id/review',auth,permit('ADMIN'),(req,res)=>{try{res.json(googleCalendar.reviewEvent(req.params.id,req.body||{},req.user.id));}catch(error){res.status(error.status||400).json({error:error.message});}});
app.post('/api/google-calendar/events/:id/ignore',auth,permit('ADMIN'),(req,res)=>{try{res.json(googleCalendar.ignoreEvent(req.params.id));}catch(error){res.status(error.status||400).json({error:error.message});}});
const inventoryService=createInventoryService({db,notifications:notificationCenter});
const automationOutbox=createAutomationOutbox({db,notifications:notificationCenter});
workshopPayments=createWorkshopPayments({
  db,env:process.env,transactionalEmail,automationOutbox,notifications:notificationCenter,uploadDir:UPLOAD_DIR,
  appBaseUrl:process.env.APP_BASE_URL||"https://klavierhaus-erp.onrender.com"
});
workshopPayments.registerPublicRoutes(app);
const customerAutomation=createCustomerAutomation({db,transactionalEmail,automationOutbox});
const customerAutomationTask=createBackgroundTask({name:"CUSTOMER-AUTOMATION",run:()=>customerAutomation.sweep(),intervalMs:30*60*1000,initialDelayMs:2000,isAvailable:()=>db.open});
const automationTask=createBackgroundTask({name:"AUTOMATION-OUTBOX",run:()=>automationOutbox.processDue(20),intervalMs:60000,initialDelayMs:1000,isAvailable:()=>db.open});
app.use("/api/public/website-contact-leads",(req,res,next)=>{
  if(req.method!=="POST")return next();
  const originalJson=res.json.bind(res);
  res.json=body=>{
    if(res.statusCode===201&&body?.id&&notificationCenter){
      try{
        const row=db.prepare("SELECT id,name,lead_type,message,assigned_user_id FROM website_contact_leads WHERE id=?").get(body.id);
        if(row)notificationCenter.emit({
          category:"WEBSITE_LEAD",entityType:"WEBSITE_LEAD",entityId:String(row.id),
          titleEn:"New website enquiry",titleHu:"Új weboldali megkeresés",
          bodyEn:`${row.name} · ${String(row.lead_type||"").replaceAll("_"," ")}${row.message?` · ${String(row.message).slice(0,220)}`:""}`,
          bodyHu:`${row.name} · ${String(row.lead_type||"").replaceAll("_"," ")}${row.message?` · ${String(row.message).slice(0,220)}`:""}`,
          actionUrl:"#cms",severity:"INFO",recipients:row.assigned_user_id?[row.assigned_user_id]:null
        });
      }catch(error){console.warn("[NOTIFICATION-WEBSITE-LEAD]",error.message);}
    }
    return originalJson(body);
  };
  next();
});
registerPrivateAppointmentRoutes({
  app,db,auth,permit,audit,notifications:notificationCenter,transactionalEmail,
  websiteBaseUrl:process.env.WEBSITE_BASE_URL||"https://klavierhaus-home.onrender.com",env:process.env
});
registerRound1CoreRoutes({app,db,auth,permit,audit,intakeMediaUpload,masterDataImportUpload,notifications:notificationCenter});
registerRound2WorkflowRoutes({app,db,auth,permit,audit,customerAutomation,inventoryService,googleCalendar});
registerRound3FinanceRoutes({app,db,auth,permit,requireSuperadmin,audit,uploadDir:UPLOAD_DIR,transactionalEmail,automationOutbox,customerAutomation,workshopPayments});
registerAdminUxV6Routes({app,db,auth,permit,audit,uploadDir:UPLOAD_DIR,appBaseUrl:process.env.APP_BASE_URL||"https://klavierhaus-erp.onrender.com",inventoryService});
registerOperationsEnhancementRoutes({app,db,auth,permit,audit,uploadDir:UPLOAD_DIR});
registerInventoryRoutes({app,db,auth,permit,audit,inventoryService});
registerArchiveCenterRoutes({app,db,auth,permit,audit,uploadDir:UPLOAD_DIR,transactionalEmail,notifications:notificationCenter});
registerWebsiteBackupResetRoutes({
  app,db,auth,permit,requireSuperadmin,audit,
  backupDir:process.env.BACKUP_DIR||path.join(__dirname,"backups"),
  websiteBaseUrl:process.env.WEBSITE_BASE_URL||"https://klavierhaus-home.onrender.com"
});

registerWebsiteContentRoutes({
  app,db,auth,permit,audit,websiteImageUpload,websiteImageDir:WEBSITE_IMAGE_DIR,
  websiteBaseUrl:process.env.WEBSITE_BASE_URL||"https://klavierhaus-home.onrender.com",
  erpBaseUrl:process.env.APP_BASE_URL||"https://klavierhaus-erp.onrender.com"
});
registerWebsitePresentationRoutes({app,db,auth,permit,audit});
registerPianoBrandRoutes({app,db,auth,permit,audit,erpBaseUrl:process.env.APP_BASE_URL||"https://klavierhaus-erp.onrender.com"});
registerWebsiteCatalogRoutes({app,db,auth,permit,audit,erpBaseUrl:process.env.APP_BASE_URL||"https://klavierhaus-erp.onrender.com"});
const websitePlatform=registerWebsitePlatformRoutes({
  app,db,auth,permit,requireSuperadmin,audit,websiteImageUpload,websiteImageDir:WEBSITE_IMAGE_DIR,
  erpBaseUrl:process.env.APP_BASE_URL||"https://klavierhaus-erp.onrender.com",
  websiteBaseUrl:process.env.WEBSITE_BASE_URL||"https://klavierhaus-home.onrender.com",
  transactionalEmail,env:process.env,notifications:notificationCenter,isSuspended:()=>serviceSuspension.isSuspended()
});
const conversationRuntime=registerWebsiteConversationRoutes({
  app,db,auth,permit,customerConversationUpload,uploadDir:UPLOAD_DIR,notifications:notificationCenter,transactionalEmail,
  websiteBaseUrl:process.env.WEBSITE_BASE_URL||"https://klavierhaus-home.onrender.com",env:process.env
});

app.use(uploadErrorHandler);
app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  console.error("[API]",err?.stack||err);
  res.status(500).json({error:"INTERNAL_SERVER_ERROR"});
});

const backgroundTasks=[customerAutomationTask,automationTask,conversationRuntime.inactivityTask];
const runtimeListeners=new Set();
function stopBackgroundTasks(){
  websitePlatform.seoRuntime.scheduler.stop();
  return Promise.all(backgroundTasks.map(task=>task.stop())).then(()=>undefined);
}
function startServer(port=PORT){
  const server=app.listen(port,()=>{
    runtimeListeners.add(server);
    console.log(`Klavierhaus ERP six-module compliance build listening on :${server.address().port}`);
    for(const task of backgroundTasks)task.start();
    websitePlatform.seoRuntime.scheduler.start();
  });
  server.once("close",()=>{
    runtimeListeners.delete(server);
    if(!runtimeListeners.size)void stopBackgroundTasks();
  });
  return server;
}
if(require.main===module)startServer();

module.exports={app,db,startServer,stopBackgroundTasks,backgroundStatus:()=>backgroundTasks.map(task=>task.status())};
