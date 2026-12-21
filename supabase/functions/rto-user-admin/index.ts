import {createClient} from "npm:@supabase/supabase-js@2.120.1";
import {makeHandler} from "./handler.mjs";

const url=Deno.env.get("SUPABASE_URL")!;
const anon=Deno.env.get("SUPABASE_ANON_KEY")!;
const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const admin=createClient(url,service,options);

Deno.serve(makeHandler({
 async authorize(token:string){
  const {data,error}=await admin.auth.getUser(token);
  if(error||!data.user||data.user.is_anonymous)return null;
  const caller=createClient(url,anon,{...options,global:{headers:{Authorization:"Bearer "+token}}});
  const {data:role,error:roleError}=await caller.rpc("rto_lite_role");
  return {admin:!roleError&&role==="admin",client:caller,id:data.user.id};
 },
 async createAuthUser(email:string,password:string){
  // The Super Admin verifies the employee email and shares the initial password privately.
  const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
  return {id:data.user?.id,error};
 },
 async approve(caller:any,params:any){
  const {data,error}=await caller.client.rpc("rto_lite_manage_member",params);
  return {id:data,error};
 },
 async findMember(caller:any,id:string){
  const {data,error}=await caller.client.from("rto_lite_members").select("user_id,role").eq("user_id",id).maybeSingle();
  return error?null:data;
 },
 async resetPassword(id:string,password:string){
  const {error}=await admin.auth.admin.updateUserById(id,{password});
  return {error};
 }
}));
