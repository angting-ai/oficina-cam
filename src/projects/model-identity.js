// @ts-check
/** Null when the page has no secure context to hash with. */
export async function stlFingerprint(buffer){
 if(!globalThis.crypto?.subtle)return null;
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
 return Array.from(digest,value=>value.toString(16).padStart(2,'0')).join('');
}

/** Exact comparison. A linked model that differs in any vertex invalidates its paths. */
export function sameSTLGeometry(a,b){
 return !!a&&!!b&&a.size.every((v,i)=>v===b.size[i])&&a.triangles.length===b.triangles.length&&
  a.triangles.every((triangle,i)=>triangle.every((v,j)=>v===b.triangles[i][j]));
}
