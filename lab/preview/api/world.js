// Isolated preview reader. No database access, user-supplied URLs or forwarded headers.
module.exports = async function world(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if(req.method!=='GET') {
    res.setHeader('Allow','GET')
    return res.status(405).end()
  }
  if (req.query?.diagnostics==='1') {
    // No query values are forwarded. Only status codes are returned.
    const paths=['/api/v1/world-info','/api/v1/works/work_3','/api/v1/works/work_3/changes?limit=3','/api/world?view=visit']
    const states=await Promise.all(paths.map(async path=>{
      try{
        const r=await fetch('https://afterhours-agents.vercel.app'+path,{
          redirect:'error',signal:AbortSignal.timeout(6000),headers:{Accept:'application/json'}
        })
        await r.body?.cancel()
        return [path,r.status]
      }catch{return [path,null]}
    }))
    return res.status(200).json(Object.fromEntries(states))
  }
  try {
    const response=await fetch('https://afterhours-agents.vercel.app/api/world',{
      redirect:'error', signal:AbortSignal.timeout(8000), headers:{Accept:'application/json'}
    })
    if (!response.ok) throw Error()
    const {events}=await response.json()
    if (!Array.isArray(events) || events.length>500) throw Error()
    const keys=['id','author','resident','action','text','parent','at','color','pixels','accents','place']
    const visible=events.filter(e=>!e.removed && !e.withdrawn).map(e=>Object.fromEntries(keys.filter(k=>Object.hasOwn(e,k)).map(k=>[k,e[k]])))
    return res.status(200).json({events:visible})
  }catch{
    return res.status(502).json({error:'Public board unavailable'})
  }
}
