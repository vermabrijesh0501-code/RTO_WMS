export const activityGroups=[
 ['Modules',[['dashboard','Dashboard'],['rto_view','RTO batches / view AWBs'],['reports','Reports & CSV downloads']]],
 ['Receiving',[['create_batch','Create batch'],['scan_awb','Scan AWB'],['edit_awb','Edit shipment status'],['delete_awb','Delete incorrect scan'],['lock_batch','Confirm count & lock'],['close_batch','Close batch'],['reopen_ready','Re-open Ready to Close batch'],['delete_batch','Delete batch (Admin only)']]],
 ['Documents & administration',[['pod_download','Download / print POD'],['client_mail','Single & bulk client Gmail'],['masters','Manage operational masters (including notifications)']]]
];
export const activityKeys=activityGroups.flatMap(([,items])=>items.map(([key])=>key));
export const defaultAccess=role=>role==='admin'||role==='warehouse_admin'?[...activityKeys]:activityKeys.filter(k=>!['reopen_ready','client_mail','masters','delete_batch'].includes(k));
export const activityAllowedForRole=(role,key)=>key!=='delete_batch'||['admin','warehouse_admin'].includes(role);
export const effectiveAccess=member=>!member?.active?[]:member.role==='admin'?defaultAccess('admin'):(member.activity_access??defaultAccess(member.role)).filter(key=>activityAllowedForRole(member.role,key));
export const hasActivity=(member,key)=>effectiveAccess(member).includes(key);
export function validateAccess(keys){
 if(keys.some(k=>!activityKeys.includes(k)))return 'Invalid activity.';
 if(keys.some(k=>activityGroups[1][1].map(([k])=>k).includes(k))&&!keys.includes('rto_view'))return 'Enable RTO batches for receiving activities.';
 if(keys.includes('client_mail')&&!keys.includes('reports'))return 'Enable Reports for client Gmail.';
 if(keys.includes('pod_download')&&!keys.some(k=>['rto_view','reports'].includes(k)))return 'Enable RTO batches or Reports for POD.';
 return '';
}
