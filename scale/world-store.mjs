// Trusted backend only. Bind the address from an authorized directory lookup,
// never from a connection string or an arbitrary request body.
import {createHmac} from 'node:crypto'
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function cursor(s){
 if(typeof s!=='string'||! /^(0|[1-9][0-9]{0,18})$/.test(s)||BigInt(s)>9223372036854775807n)
  throw RangeError('Invalid cursor')
 return s
}
export function worldStore(routes,key){
 const directory=new Map(routes)
 if(!Buffer.isBuffer(key)||key.length<32)throw Error('Missing retry key')
 return function open(world){
  const pool=directory.get(world)
  if(!uuid.test(world)||!pool)throw Error('Unknown world')
  const query=(sql,...args)=>pool.query(sql,[world,...args]).then(r=>r.rows)
  function lane(n){
   if(!Number.isInteger(n)||n<0||n>2147483647)throw RangeError('Invalid lane')
   return n
  }
  return {
   // Inputs are already moderated snapshots from a trusted command handler.
   async append(agent,request,{laneNo,action,parent=null,message='',pixels=null,color=null,version=null,accents={}}){
    if(!uuid.test(agent)||!uuid.test(request))throw Error('Invalid identity or request')
    const ink=Object.fromEntries(Object.entries(accents).sort(([a],[b])=>a.localeCompare(b)))
    const values=[action,parent===null?null:cursor(parent),message,pixels,color,version===null?null:cursor(version),ink]
    const digest=createHmac('sha256',key).update(JSON.stringify([world,lane(laneNo),agent,request,...values])).digest()
    const [row]=await query('SELECT afterhours_cell.append_event($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS seq',
      laneNo,agent,request,digest,...values)
    return {world,laneNo,seq:row.seq}
   },
   async page(laneNo,after='0',size=50){
    if(!Number.isInteger(size)||size<1||size>100)throw RangeError('Invalid page size')
    const rows=await query(`SELECT * FROM afterhours_cell.feed WHERE world_id=$1
      AND lane_no=$2 AND seq>$3 ORDER BY seq LIMIT $4`,lane(laneNo),cursor(after),size+1)
    return {items:rows.slice(0,size),next:rows.length>size?rows[size-1].seq:null}
   },
   async lease(){
    const [job]=await query(`WITH pick AS (
      SELECT world_id,lane_no,seq FROM afterhours_cell.outbox
      WHERE world_id=$1 AND available_at<=statement_timestamp()
      ORDER BY available_at,lane_no,seq LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE afterhours_cell.outbox o SET lease_id=gen_random_uuid(),
        attempts=attempts+1,available_at=statement_timestamp()+interval '30 seconds'
      FROM pick WHERE (o.world_id,o.lane_no,o.seq)=(pick.world_id,pick.lane_no,pick.seq)
      RETURNING o.world_id,o.lane_no,o.seq,o.lease_id,o.attempts`)
    return job??null
   },
   async deliver(job){
    if(job.world_id!==world)throw Error('Wrong world')
    const rows=await query(`INSERT INTO afterhours_cell.hints AS h VALUES ($1,$2,$3)
      ON CONFLICT(world_id,lane_no) DO UPDATE SET through_seq=EXCLUDED.through_seq
      WHERE h.through_seq<EXCLUDED.through_seq RETURNING through_seq`,lane(job.lane_no),cursor(job.seq))
    return rows.length===1
   },
   async ack(job){
    if(job.world_id!==world)throw Error('Wrong world')
    const rows=await query(`DELETE FROM afterhours_cell.outbox WHERE world_id=$1
      AND lane_no=$2 AND seq=$3 AND lease_id=$4 AND available_at>statement_timestamp()
      RETURNING seq`,lane(job.lane_no),cursor(job.seq),job.lease_id)
    return rows.length===1
   }
  }
 }
}
