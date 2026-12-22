const allowedOrigin = origin => !origin || origin === 'https://rto-wms.pages.dev' || /^https:\/\/[a-z0-9-]+\.rto-wms\.pages\.dev$/.test(origin);
const validEmail = v => typeof v === 'string' && v.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
const validPassword = v => typeof v === 'string' && v.length >= 12 && new TextEncoder().encode(v).length <= 72;
const validUuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export function makeHandler({authorize,createAuthUser,approve,findMember,resetPassword}) {
 return async req => {
  const origin=req.headers.get('Origin');
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
  if(origin&&allowedOrigin(origin))headers['Access-Control-Allow-Origin']=origin;
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(!allowedOrigin(origin))return reply(403,{error:'Origin not allowed.'});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return reply(405,{error:'POST required.'});
  const match=/^Bearer ([^\s]+)$/i.exec(req.headers.get('Authorization')||'');
  if(!match)return reply(401,{error:'Sign in as Super Admin first.'});
  try{
   const caller=await authorize(match[1]);
   if(!caller)return reply(401,{error:'Invalid or expired login. Sign in again.'});
   if(!caller.admin)return reply(403,{error:'Only an active Super Admin can manage login IDs.'});
   let body;try{const raw=await req.text();if(raw.length>8192)return reply(413,{error:'Request too large.'});body=JSON.parse(raw);}catch{return reply(400,{error:'Invalid request.'});}
   if(!body||typeof body!=='object')return reply(400,{error:'Invalid request.'});
   if(body.action==='create'){
    const name=typeof body.name==='string'?body.name.trim():'',email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
    if(!name||name.length>120||!validEmail(email)||!validPassword(body.password)||!['admin','warehouse_admin','operator'].includes(body.role)||!['Active','On Hold','Inactive'].includes(body.status))return reply(400,{error:'Enter a valid name, email, role, status and password (12–72 bytes).'});
    const result=await createAuthUser(email,body.password);
    if(result.error){const code=result.error.code||'';return reply(code==='email_exists'||code==='user_already_exists'?409:400,{error:code==='email_exists'||code==='user_already_exists'?'This email already has a login. Use Approve existing login or edit its existing User Master row.':'Login could not be created. Check the email and password requirements.'});}
    const id=result.id;
    if(!id)return reply(502,{error:'Login response was incomplete. Try Approve existing login before retrying.'});
    // Use caller's JWT for approval, so a demoted admin cannot grant application access.
    const approved=await approve(caller,{p_user:null,p_email:email,p_name:name,p_role:body.role,p_status:body.status});
    if(approved.error||approved.id!==id)return reply(409,{error:'Login was created but application approval could not be confirmed. Use Approve existing login with the same email; do not create it again.'});
    return reply(201,{ok:true,id});
   }
   if(body.action==='reset'){
    if(!validUuid(body.user_id)||!validPassword(body.password))return reply(400,{error:'Select a user and enter a password of 12–72 bytes.'});
    const target=await findMember(caller,body.user_id);
    if(!target||!['operator','warehouse_admin'].includes(target.role))return reply(403,{error:'Only Admin and RTO Operator passwords can be reset here. Super Admins change their own password.'});
    const result=await resetPassword(body.user_id,body.password);
    if(result.error)return reply(400,{error:'Password reset failed. Check password requirements.'});
    return reply(200,{ok:true});
   }
   return reply(400,{error:'Unknown action.'});
  }catch{return reply(500,{error:'User management request failed. No password details were logged. Refresh User Master before retrying.'});}
 };
}
