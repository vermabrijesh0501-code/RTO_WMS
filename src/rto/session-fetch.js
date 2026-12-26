// Retry only an explicit rejected expired JWT, before a database action executed.
// Auth requests themselves use unwrapped fetch, avoiding a refresh recursion.
export function makeSessionFetch(baseFetch,refreshSession){
 let refreshing=null;
 return async(input,init)=>{
  const response=await baseFetch(input,init);
  const pathname=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url).pathname;
  if(response.status!==401||(!pathname.startsWith('/rest/v1/')&&!pathname.startsWith('/storage/v1/')))return response;
  let body;try{body=await response.clone().json();}catch{return response;}
  if(!/jwt.*expired|expired.*jwt/i.test(String(body?.message||body?.error||'')))return response;
  if(!refreshing)refreshing=Promise.resolve().then(refreshSession).catch(()=>null).finally(()=>{refreshing=null;});
  const token=await refreshing;if(!token)return response;
  // SDK requests supply a URL and init; do not replay consumed Request streams.
  if(typeof input!=='string'&&!(input instanceof URL))return response;
  const headers=new Headers(init?.headers);headers.set('Authorization','Bearer '+token);
  return baseFetch(input,{...init,headers});
 };
}
