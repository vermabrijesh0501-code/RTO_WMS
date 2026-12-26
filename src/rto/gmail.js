// Browser-only OAuth; never persist Google access tokens or request mail read access.
export const EMAIL_SCOPE='https://www.googleapis.com/auth/userinfo.email';
export const GMAIL_SCOPE='https://www.googleapis.com/auth/gmail.compose';
export const GMAIL_SEND_SCOPE='https://www.googleapis.com/auth/gmail.send';
export const validClientId=id=>typeof id==='string' && /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id) && id.length<=256;
export function emailAddresses(value,required=false){
 const items=String(value||'').trim().split(/[,;]/).map(x=>x.trim()).filter(Boolean);
 if((required&&!items.length)||items.some(x=>!/^[-+.'\w]+@[-.\w]+\.[a-zA-Z]{2,}$/.test(x)))throw Error('Check the client To/CC email in Notification Master.');
 return [...new Set(items)].join(', ');
}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
const folded64=bytes=>b64(bytes).match(/.{1,76}/g)?.join('\r\n')||'';
const encode=new TextEncoder();
export async function composeMime({from='',to,cc,subject,body,html,attachments,boundary='rto-'+crypto.randomUUID()}){
 to=emailAddresses(to,true);cc=emailAddresses(cc);from=emailAddresses(from);if(from.includes(','))throw Error('Only one From email is supported.');
 if(!/^[a-z0-9-]+$/i.test(boundary))throw Error('Invalid boundary');
 const alt=boundary+'-alternative';
 const textPart=['Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',folded64(encode.encode(body)),''];
 const bodyParts=html?['Content-Type: multipart/alternative; boundary="'+alt+'"','','--'+alt,...textPart,'--'+alt,'Content-Type: text/html; charset=UTF-8','Content-Transfer-Encoding: base64','',folded64(encode.encode(html)),'','--'+alt+'--','']:textPart;
 let message=[...(from?['From: '+from]:[]),'To: '+to,...(cc?['Cc: '+cc]:[]),'Subject: =?UTF-8?B?'+b64(encode.encode(subject))+'?=','MIME-Version: 1.0','Content-Type: multipart/mixed; boundary="'+boundary+'"','','--'+boundary,...bodyParts].join('\r\n');
 let total=0;
 for(const {name,blob} of attachments){
  if(!/^[\w.-]+\.(pdf|xlsx)$/i.test(name)||!blob)throw Error('Invalid attachment');
  const excel=name.toLowerCase().endsWith('.xlsx');
  total+=blob.size;if(total>18*1024*1024)throw Error('Attachments exceed 18 MB. Download and send in separate emails.');
  const bytes=new Uint8Array(await blob.arrayBuffer());
  if(excel?(bytes[0]!==80||bytes[1]!==75):new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('Invalid '+(excel?'Excel':'POD PDF')+': '+name);
  message+=['--'+boundary,'Content-Type: '+(excel?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/pdf')+'; name="'+name+'"','Content-Transfer-Encoding: base64','Content-Disposition: attachment; filename="'+name+'"','',folded64(bytes),''].join('\r\n');
 }
 return message+'--'+boundary+'--\r\n';
}
export const gmailRaw=mime=>b64(encode.encode(mime)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
let scriptPromise;
export function loadGoogleIdentity(){
 if(globalThis.google?.accounts?.oauth2)return Promise.resolve(globalThis.google.accounts.oauth2);
 if(!scriptPromise)scriptPromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;
  const timer=setTimeout(()=>{script.remove();reject(Error('Google authorization timed out. Please reopen the draft.'));},15000);
  script.onload=()=>{clearTimeout(timer);globalThis.google?.accounts?.oauth2?resolve(globalThis.google.accounts.oauth2):reject(Error('Google authorization is unavailable.'));};
  script.onerror=()=>{clearTimeout(timer);script.remove();reject(Error('Could not load Google authorization.'));};
  document.head.append(script);
 }).catch(e=>{scriptPromise=null;throw e;});
 return scriptPromise;
}
// Invoke synchronously from a user's explicit click, after GIS has loaded.
export function authorizeGmail(oauth,clientId,requireEmail=false,loginHint='',scope=GMAIL_SCOPE){
 if(!validClientId(clientId))return Promise.reject(Error('Gmail OAuth Client ID is missing or invalid.'));
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Google authorization timed out. Please try again.')),120000);
  const fail=msg=>{clearTimeout(timer);reject(Error(msg));};
  try{
   const client=oauth.initTokenClient({client_id:clientId,scope:requireEmail?scope+' '+EMAIL_SCOPE:scope,include_granted_scopes:false,...(loginHint?{login_hint:loginHint}:{}),
    callback:response=>{
     if(response.error||!response.access_token)return fail('Gmail authorization was not completed: '+(response.error||'no access token'));
     if(!oauth.hasGrantedAllScopes(response,scope,...(requireEmail?[EMAIL_SCOPE]:[])))return fail('Gmail permission was not granted.');
     clearTimeout(timer);resolve(response.access_token);
    },error_callback:()=>fail('Google authorization popup was closed or blocked. Please try again.')});
   client.requestAccessToken({prompt:'select_account'});
  }catch{fail('Could not start Google authorization. Check the OAuth configuration.');}
 });
}
export async function createGmailDraft(mime,token,request=globalThis.fetch){
 // Only the drafts endpoint is used. Never send, automatically retry or store a token.
 const response=await request('https://gmail.googleapis.com/gmail/v1/users/me/drafts',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({message:{raw:gmailRaw(mime)}})});
 if(!response.ok){
  if(response.status===401)throw Error('Google authorization expired. Reopen the draft and authorize again.');
  if(response.status===403)throw Error('Gmail permission or Gmail API access denied. Check Google Cloud setup.');
  throw Error('Gmail draft creation failed (HTTP '+response.status+'). Check Gmail Drafts before retrying.');
 }
 const result=await response.json();if(!result.id)throw Error('Draft creation could not be confirmed. Check Gmail Drafts before retrying.');
 return result.id;
}

export async function verifyGmailSender(token,expected,request=globalThis.fetch){
 const response=await request('https://www.googleapis.com/oauth2/v3/userinfo',{headers:{Authorization:'Bearer '+token}});
 if(!response.ok)throw Error('Could not verify the authorized Gmail address.');
 const info=await response.json();
 if(!info.email_verified||String(info.email).toLowerCase()!==expected.toLowerCase())throw Error('Select the configured From Gmail: '+expected);
 return info.email;
}

// Called only after an explicit, per-client review and Send confirmation.
export async function sendGmailMessage(mime,token,request=globalThis.fetch){
 const response=await request('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({raw:gmailRaw(mime)})});
 if(!response.ok){
  const known=[400,401,403,429].includes(response.status);
  const error=Error(known?'Gmail rejected the send (HTTP '+response.status+'). Check authorization, addresses and quota.':'Gmail send not confirmed (HTTP '+response.status+'). Check Sent before retrying.');
  error.sendUnknown=!known;throw error;
 }
 const result=await response.json();if(!result.id){const e=Error('Send not confirmed. Check Gmail Sent before retrying.');e.sendUnknown=true;throw e;}
 return result.id;
}
