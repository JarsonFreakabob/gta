import {fileResponse} from './core.mjs?v=19';
export async function localAssetResponse(file,request,type,reopen) {
 let response=fileResponse(file,request,type);
 if(response.status===416&&reopen)response=fileResponse(await reopen(),request,type);
 return response;
}
