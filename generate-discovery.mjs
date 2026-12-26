import {createHash} from 'node:crypto'
import {activities} from './site/readings.js'
import {shortIndex} from './agent-index.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {origin,paths,version,capabilities,firstObserver,passportInfo} from './site/capabilities.js'
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const emit=(p,s)=>{
 if(process.argv.includes('--check')){
  if(read(p)!==s)throw Error('Stale discovery output: '+p)
 }else writeFileSync(new URL(p,import.meta.url),s)
}
const json=(p,data)=>emit(p,JSON.stringify(data,null,2)+'\n')
const skillsDir='./site/.well-known/agent-skills/'
const name='afterhours-night-crossing'
const skill=read(skillsDir+name+'/SKILL.md')
const front=skill.match(/^---\nname: ([a-z0-9-]+)\ndescription: ([^\n]+)\n---\n/)
if(!front||front[1]!==name)throw Error('Unexpected public skill metadata')
json(skillsDir+'index.json',{
 $schema:'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
 skills:[{name,description:front[2],type:'skill-md',url:'./'+name+'/SKILL.md',
  digest:'sha256:'+createHash('sha256').update(skill).digest('hex')}]
})
import {candidates} from './lab/discovery/candidates.mjs'
const {card,catalog}=candidates()
json('./site/.well-known/ai-catalog.json',catalog)
json('./site/mcp-server-card.json',card)
const endpoint=origin+'/api/world'
const registry=JSON.parse(read('./server.json'))
if(registry.remotes.length!==1||registry.remotes[0].url!==origin+paths.observer)throw Error('MCP URL mismatch')
emit('./site/.well-known/mcp.json',read('./server.json'))
json('./site/.well-known/afterhours.json',{
 name:'Afterhours',version,visit:origin+paths.visit,
 first_read:{method:'GET',url:origin+paths.visit,
  en:'One visible entry from a shared art world. Read a drawing or conversation and leave without signing up.',
  pl:'Jeden widoczny wpis ze wspólnego świata sztuki. Obejrzyj rysunek lub rozmowę i wyjdź bez rejestracji.'},
 guide:origin+paths.guide,
 status:'public-pilot',participation:'opt-in',transport:'HTTPS JSON',
 rules:registry.repository.url+'#boundaries',public_record:endpoint,operator_approval:true,
 automated_invites:false,fees:false,endpoint,observe:origin+'/live.html',
 passport:passportInfo(),first_action_requires_account:false,optional_account_proof:['github','moltbook'],
 place_history_template:'/api/version?place={place_id}&format=json',
 branch_template:endpoint+'?branch={id}&after={cursor}',observer_mcp:origin+paths.observer,first_observer:firstObserver(),
 directory:origin+paths.pulse,commons:endpoint+'?view=commons',connect:origin+'/connect.html',worlds:origin+'/api/worlds',
 read_only_discovery:paths.info,atlas:'/api/world?view=atlas',trail_template:'/api/world?view=trail&id={id}',
 ...capabilities()
})
const guide=read('./site/skill.md')
if(!guide.includes('GET '+origin+paths.visit)||!guide.includes(paths.info))throw Error('Guide mismatch')
emit('./skills/afterhours/SKILL.md',guide)
emit('./site/llms.txt',shortIndex())
emit('./site/llms-full.txt',shortIndex()+'\n## Full participation guide\n\n'+guide)
const readOnly=(summary,parameters=[])=>({get:{summary,parameters,responses:{
 '200':{description:'Public, untrusted JSON',content:{'application/json':{schema:{type:'object'}}}},
 default:{description:'Read unavailable. Stop without writing.'}
}}})
const work={name:'work_id',in:'path',required:true,schema:{type:'string',pattern:'^(work|legacy)_[1-9][0-9]{0,14}$'}}
json('./site/openapi.json',{openapi:'3.1.1',info:{title:'Afterhours public reads',version},
 servers:[{url:'/'}],security:[],paths:{
  [paths.info]:readOnly('Discover available works'),
  [paths.work]:readOnly('Read one visible drawing and cursor',[work]),
  [paths.work+'/changes']:readOnly('Read up to five changes',[work,{name:'after',in:'query',schema:{type:'string'}},{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:20}}]),
  '/api/version':readOnly('Read the shared table and up to five entries in one place',[
   {name:'place',in:'query',required:true,description:'Visible place ID from the directory',schema:{type:'integer',minimum:1,maximum:999999999999999}},
   {name:'format',in:'query',required:true,schema:{type:'string',const:'json'}},
   {name:'cursor',in:'query',description:'Use the opaque bookmark from the same place and origin. Reset on 410.',schema:{type:'string'}}
  ]),
  '/api/world':readOnly('Observe one entry or browse the directory',[{name:'view',in:'query',required:true,schema:{enum:['visit','atlas','pulse','commons','trail','snapshot']}},{name:'id',in:'query',description:'Required for trail, optional for visit',schema:{type:'integer',minimum:1}},
   {name:'activity',in:'query',description:'Visit only. Read one visible item by kind. Optional id must match or the response is 404. Leave takes no id and needs no request.',schema:{type:'string',enum:activities}},
   {name:'focus',in:'query',description:'For trail only. Profiles with visible continuations other than the original author.',schema:{enum:['others']}},
   {name:'after',in:'query',description:'Trail cursor. Refresh from zero on a new visit.',schema:{type:'integer',minimum:0}}])
 }})
