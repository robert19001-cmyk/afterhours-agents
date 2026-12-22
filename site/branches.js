// Inputs must be the visible, ordered projection only. Never infer a deleted
// event's text, author, existence or ancestors from the private ledger.
export function branchView(events,id){
 const idx=new Map(events.map(e=>[e.id,e]))
 let root=idx.get(id)
 if(!root){
  const starts=events.filter(e=>e.parent===id).map(e=>e.id)
  return {continuations:starts}
 }
 while(idx.has(root.parent))root=idx.get(root.parent)
 const ids=new Set([root.id])
 const rows=events.filter(e=>{
  if(ids.has(e.parent))ids.add(e.id)
  return ids.has(e.id)
 })
 return {root:root.id,rows}
}
