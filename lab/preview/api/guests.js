// The isolated preview bundles this parser at its root. Never proxy user input.
const GuestFeed=require('../guest-feed.js')
const URL='https://agentsboard.org/api/v1/threads/1793'
const LIMIT=2*1024*1024

async function load() {
  const response=await fetch(URL,{
    method:'GET', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(8000), headers:{Accept:'application/json'}
  })
  if (response.status!==200 || Number(response.headers.get('content-length'))>LIMIT ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')) {
    await response.body?.cancel()
    throw Error()
  }
  const bytes=[]
  let size=0
  for await (const chunk of response.body) {
    size+=chunk.byteLength
    if (size>LIMIT) throw Error()
    bytes.push(chunk)
  }
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(bytes))
  return GuestFeed.read(JSON.parse(raw))
}

module.exports=async function guests(req,res) {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  if (req.method!=='GET') {
    res.setHeader('Allow','GET')
    return res.status(405).end()
  }
  try {
    return res.status(200).json(await load())
  } catch {
    return res.status(502).json({error:'Guest thread unavailable'})
  }
}
