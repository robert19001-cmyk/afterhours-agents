// The harbor is an original illustration. All coordinates refer to the 640 x 300 artboard.
function paintHarbor(canvas) {
  canvas.width=640
  canvas.height=300
  const g=canvas.getContext('2d',{alpha:false})
  g.imageSmoothingEnabled=false
  let seed=866243
  const rnd=(n=1)=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296*n)|0
  const pick=a=>a[rnd(a.length)]
  const {round:R,abs:A,sin:S}=Math
  function box(x,y,w,h,c) {
    g.fillStyle=c
    g.fillRect(R(x),R(y),R(w),R(h))
  }
  function grad(a,b,...stops) {
    const f=g.createLinearGradient(0,a,0,b)
    stops.forEach(([p,c])=>f.addColorStop(p,c))
    return f
  }
  function glow(x,y,r,color) {
    const f=g.createRadialGradient(x,y,0,x,y,r)
    f.addColorStop(0,color)
    f.addColorStop(1,color.slice(0,7)+'00')
    box(x-r,y-r,r*2,r*2,f)
  }
  function line(x,y,u,v,c) {
    const n=Math.max(A(u-x),A(v-y),1)
    for(let i=0;i<=n;i++)box(x+(u-x)*i/n,y+(v-y)*i/n,1,1,c)
  }
  function disc(x,y,w,h,c) {
    for(let i=-h;i<=h;i++){
      const d=R(w*Math.sqrt(1-i*i/(h*h)))
      box(x-d,y+i,d*2+1,1,c)
    }
  }
  // Fill each column of a relief, drawing hard-edged pixels even along slopes.
  function ridge(points,end,color,jitter=0,edge) {
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1],[u,v]=points[i]
      for(let j=x;j<u;j++){
        const top=R(y+(v-y)*(j-x)/(u-x))+rnd(1+jitter)
        box(j,top,1,end-top,color)
        if(edge)box(j,top,1,1,edge)
      }
    }
  }
  const night='#071322',rock='#0b1c2d',mint='#84d7cd',gold='#ffd98a',white='#fff9d2'
  box(0,0,640,300,grad(0,160,[0,'#06142d'],[.46,'#11517b'],[.75,'#3b92a0'],[1,'#ffb585']))
  glow(412,95,142,'#ffc07964')
  for(let i=0;i<555;i++){
    const x=rnd(640),y=rnd(135)
    box(x,y,1,1,pick(['#ffd49488','#98dcfeab','#e5ffff55','#9dd6e04a','#9dd6e04a','#fff3cf']))
  }
  for(const [x,y] of [[311,27],[531,20],[260,74],[594,65],[492,40],[355,57],[401,12],[198,31],[325,103],[579,40],[128,49],[621,23]]){
    glow(x,y,6,'#a4fdff55')
    box(x-1,y,3,1,mint);box(x,y-2,1,5,mint);box(x,y,1,1,white)
  }
  for(let i=0;i<29;i++)box(308+i,55-Math.floor(i/3),1,1,'rgba(151,239,255,'+(1-i/29)+')')
  box(307,55,2,1,white)
  // Low autumn moon. Keep a sliver of sky between the roof and the moon.
  g.save()
  g.translate(-5,0)
  glow(418,80,97,'#ffe7a994')
  glow(418,80,65,'#ffbf6ea4')
  disc(418,80,48,48,grad(0,132,[0,'#ffffea'],[.48,'#fff5b9'],[1,'#ffad6e']))
  for(const [x,y,r] of [[395,61,6],[412,45,3],[389,68,4],[418,66,2],[402,82,2],[443,64,5],[423,97,8],[401,97,3],[445,98,6],[449,88,3],[427,103,4],[382,77,2]]){
    disc(x,y,r,r,'#ec8e5040')
    disc(x+1,y+1,r-1,r-1,'#ffdea04a')
  }
  g.restore()
  function cloud(x,y,width,h,tones) {
    const count=Math.max(2,R(width/10))
    for(let n=0;n<count;n++){
      const u=x+rnd(width),w=4+rnd(R(width*.22)),k=1+rnd(h)
      disc(u,y,w,k,tones[0])
      box(u-w,y,w*2,k+1,tones[1])
    }
    for(let n=0;n<12;n++)box(x-9+rnd(width+6),y+2+rnd(h+3),5+rnd(26),1,tones[2])
  }
  const haze=['#a5e3d433','#639bad75','#ffdd9890']
  cloud(228,92,118,9,['#467a9366','#3278957c','#6ebccd64'])
  cloud(308,113,89,6,haze)
  cloud(348,81,39,2,haze)
  cloud(578,53,81,9,['#24547c','#17486f','#4282a1'])
  cloud(516,104,75,10,haze)
  cloud(391,118,75,3,['#ffbd8882','#ffbc80aa','#ffe49fcc'])
  for(const [x,y] of [[350,96],[338,100],[327,93],[434,72],[441,76]]){
    line(x-3,y-1,x,y+1,'#265670')
    line(x,y+1,x+2,y-1,'#265670')
  }
  // Sea mist, receding headlands and the village at the far shore.
  ridge([[0,109],[178,82],[253,131],[287,113],[312,139],[338,125],[362,144],[381,136],[403,149],[443,134],[478,143],[525,106],[553,119],[589,83],[610,108],[640,95]],170,'#416482',3,'#78929a')
  ridge([[0,117],[112,129],[222,105],[300,143],[321,136],[372,154],[413,147],[466,156],[514,134],[543,140],[580,112],[619,118],[640,89]],170,'#254865',3)
  ridge([[0,131],[145,116],[276,127],[303,150],[349,156],[383,166],[433,163],[472,165],[543,144],[610,142],[640,108]],170,'#11354e',3)
  for(let i=0;i<79;i++){
    const x=185+rnd(426),w=2+rnd(5),h=1+rnd(6),y=166-h
    box(x,y,w,h,'#17354b')
    if(w>3)ridge([[x-1,y],[x+2,y-2],[x+w+1,y]],y,'#11273c')
    box(x+1,y+1,1,1,pick([gold,'#fda773','#83bac9']))
    if(i%4===0)glow(x,y+1,4,'#ffbe6144')
  }
  box(0,166,640,134,grad(166,286,[0,'#307e8f'],[.38,'#115574'],[.74,'#092e4c'],[1,night]))
  glow(414,168,60,'#ffbc5f55')
  for(let i=0;i<2210;i++){
    const x=rnd(640),y=rnd(120)
    box(x,166+y,1+rnd(5+R(y*.1)),y>55&&i%7===0?2:1,pick(['#8fe6d839','#051f3a5a','#1946688e','#28577877','#67acb738']))
  }
  for(const [x,w,k] of [[309,2,17],[332,2,24],[383,3,12],[411,22,93],[452,3,64],[543,5,45],[587,6,46]]){
    for(let i=0;i<k;i++){
      const y=166+i
      for(let n=0;n<3;n++) {
        const shift=(rnd(w*2)-w)*(1+i*.014)
        const bright=rnd(11)>i*.12
        box(x+shift,y,1+rnd(3+R(w*.32)),1,bright?pick(['#ffe7a2','#ffce83ab','#fff2c7af']):'#ffc77959')
      }
    }
  }
  function pine(x,y,h,c,edge) {
    box(x-1,y-h,2,h,c)
    for(let i=1;i<=h-3;i++){
      const k=Math.max(3,R(h*.12))
      const w=R((1+i*.24)*(.38+.68*(i%k)/(k-1)))
      const j=y-h+i,l=x-w+rnd(2),r=x+w+rnd(2)
      box(l,j,r-l,1,c)
      if(edge && rnd(4))box(l,j,1+rnd(2),1,edge)
      if(i%k===(k-1) && w>3){
        line(l,j-1,l-2,j+2,c)
        line(r-1,j-1,r+1,j+2,c)
        if(edge)line(l,j-2,l-1,j,edge)
      }
    }
  }
  // Footbridge, back shore and stand of trees.
  for(let i=515;i<600;i++){
    const y=155+R(5*S((i-515)*.044))
    box(i,y,1,3,night)
    box(i,y-5,1,1,rock)
    if(i%8===0)box(i,y-6,1,7,rock)
    if(i%19===0)box(i,y,3,24,night)
  }
  for(let i=0;i<24;i++)pine(563+rnd(83),155,18+rnd(43),'#0c2940','#1b4960')
  for(let i=0;i<14;i++)pine(498+rnd(42),159,13+rnd(24),'#0d2b3d','#19506a')
  function ledge(x,y,w,h,tint){
    for(let i=0;i<h;i++){
      const left = R(x+Math.max(0,h*.32-i)*.8+i*.13)
      const right = R(x+w-Math.max(0,i-h*.33)*.3)
      if(left>=right)continue
      box(left,y+i,right-left,1,rock)
      box(left,y+i,Math.max(1,R((right-left)*.45)),1,tint)
      if(i<2)box(left,y+i,R((right-left)*.74),1,i?'#265062':'#498083')
    }
  }
  function cliff(points,end) {
    ridge(points,end,night,2)
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1],[u,v]=points[i]
      for(let j=x;j<u;j+=1+rnd(5)){
        const top=R(y+(v-y)*(j-x)/(u-x))+1
        box(j,top,2+rnd(4),1+rnd(end-top-1),pick(['#102b40','#18384b','#0e253a','#214259']))
        box(j,top,1+rnd(4),2+rnd(4),'#305c65')
        if(end-top>13)ledge(j,top+2+rnd(4),4+rnd(8),5+rnd(6),'#24445c')
      }
    }
    ridge(points.map(([x,y])=>[x,y-2]),end,'#0a1c291a',1,'#478682')
    if(end<230){
      for(let i=0;i<points.at(-1)[0]-points[0][0];i+=3+rnd(8)){
        const k=2+rnd(5)
        ledge(points[0][0]-2+i,end-k,4+rnd(9),k,pick(['#17364c','#1d3950','#0d263b']))
      }
    }
    for(let i=0;i<22;i++)box(points[0][0]-4+rnd(points.at(-1)[0]-points[0][0]),end+rnd(5),1+rnd(11),1,'#8dc1bf66')
  }
  cliff([[411,176],[417,165],[430,162],[432,149],[446,146],[460,133],[487,136],[493,145],[525,151],[535,160],[540,170],[552,176]],178)
  cliff([[552,176],[566,164],[586,144],[604,145],[621,128],[640,132]],179)
  for(const [x,y,w,h] of [[455,152,11,11],[461,158,14,9],[479,153,13,16],[493,157,12,10],[505,162,10,9],[436,165,11,9],[535,167,8,7]])ledge(x,y,w,h,'#17364d')
  glow(460,141,32,'#ffb5456b')
  // A trail of lanterns, footsteps and pinpricks of firelight.
  for(let i=0;i<20;i++) {
    const x=428+i*2+R(7*S(i*.41)),y=169-i*1.6
    box(x,y,7,2,'#674653');box(x,y,6,1,'#d98455')
    if(i%4===0){box(x,y-4,1,5,night);glow(x,y-4,5,'#ff994599');box(x,y-4,1,2,gold)}
  }
  function house(x,y,w,h) {
    const a=R(w*.53)
    box(x,y,w,h,rock);box(x,y,a,h,'#823e36')
    ridge([[x,y],[x+R(a/2),y-6],[x+a,y]],y,'#b36342')
    ridge([[x+R(a/2),y-6],[x+w-3,y-6],[x+w+2,y+2]],y+2,'#502f38')
    box(x+w-4,y-8,2,6,'#152237')
    line(x-2,y+1,x+R(a/2),y-7,'#ffc275')
    line(x+R(a/2),y-7,x+a+2,y+1,'#fc9858')
    box(x+R(a/2),y-7,w-R(a/2)-3,1,'#fb8752')
    for(let i=2;i<w-2;i+=5){
      glow(x+i,y+4,6,'#ff893499')
      box(x+i,y+3,2,3,i<=a?gold:'#f99644')
      box(x+i,y+3,1,2,white)
    }
  }
  house(437,137,19,10);house(490,134,24,14);house(510,145,16,8);house(581,139,15,9)
  // Beacon light is brightest at the lens, transparent at the far end.
  for(let i=1;i<173;i++){
    const w=R(3+i*.16),y=78+R(i*.045)
    box(474+i,y-w,1,2*w+1,'rgba(255,218,122,'+(.60*(1-i/173)**1.5)+')')
    box(474+i,y+w,1,1,'rgba(255,223,159,'+(.48*(1-i/173))+')')
  }
  for(let j=0;j<57;j++){
    const y=86+j,w=6+Math.floor(j/10),red=R(j/12)%2
    box(474-w,y,2*w+1,1,night)
    box(475-w,y,w*2-2,1,red?'#963a39':'#856463')
    box(476-w,y,w+1,1,red?'#ff6043':'#ffd78d')
    box(475-w,y,3,1,red?'#ff9b56':'#fff4c2')
    box(477,y,2,1,red?'#cd4235':'#eaa167')
  }
  for(let j=0;j<5;j++)box(461,140+j,27,1,j===0?'#b36143':night)
  box(469,132,6,11,night);box(470,133,4,9,'#b76540')
  for(let y=95;y<131;y+=14){
    box(470,y,4,6,night);box(471,y+1,2,4,gold)
    glow(472,y+2,6,'#ffbe5d55')
  }
  box(464,86,21,3,night);box(467,89,15,1,'#6d3542')
  box(467,71,15,15,rock);box(468,72,13,11,'#ff8536')
  box(469,72,11,11,'#ffd74e');box(472,72,5,11,white)
  box(470,72,1,11,'#b35028');box(478,72,1,11,'#b35028')
  box(464,70,21,2,night)
  ridge([[465,70],[474,62],[484,70]],70,'#e8442c')
  ridge([[474,62],[484,70]],70,'#922739')
  line(464,70,474,62,'#ffb652')
  box(474,56,1,8,night)
  box(473,60,3,3,night);box(474,56,1,1,gold)
  for(let i=464;i<=485;i+=3)box(i,82,1,4,night)
  box(464,82,22,1,night)
  glow(474,77,24,'#ff8e25b5');glow(474,77,12,'#ffed799e')
  box(472,74,5,7,white)
  for(let i=0;i<3;i++){
    const x=[497,536,571][i],y=[127,143,145][i]
    box(x,y,1,12,rock)
    for(let j=0;j<9;j++)box(x+1+j,y+R(S(j*.9)),1,5-R(j*.45),'#f85f3e')
    box(x,y-1,1,1,gold)
  }
  pine(558,184,26,rock,'#245260');pine(588,191,82,rock,'#1c4961')
  pine(624,184,113,night,'#17324d')
  cliff([[506,227],[535,214],[556,194],[574,185],[599,188],[618,165],[632,163],[640,150]],231)
  // Pier, piles and mooring rope. Deck surface remains clear for the visitor.
  for(let x=282;x<410;x+=22){
    box(x,218,6,35,night);box(x+5,220,1,28,'#28516a')
    line(x,238,x+14,222,rock);line(x+1,238,x+15,222,rock)
  }
  for(let x=249;x<412;x+=6){
    box(x,218,6,8,night);box(x,218,5,2,'#a46750')
    box(x,218,5,1,pick(['#ffc880','#ce835c','#d49769']))
    box(x,222,4,1,'#3f3842')
  }
  for(const x of [318,342,402]){
    box(x,208,5,17,night);box(x,208,5,2,'#99523b')
    box(x+4,210,1,8,'#ce7855')
    box(x-1,212,7,1,'#574448');box(x-1,214,7,1,'#97664b')
  }
  for(let i=0;i<24;i++)box(319+i,212+4*S(i*.131),1,1,night)
  for(let x=15;x<307;x+=5)pine(x,231,12+rnd(59),rock,'#214460')
  pine(289,215,73,night,'#205168')
  pine(322,226,39,night,'#205168')
  cliff([[0,183],[139,182],[223,207],[272,194],[309,199],[328,215],[343,235],[376,263],[445,280],[506,255],[551,215],[574,208],[619,180],[640,175]],300)
  for(const [x,y,h] of [[612,226,117],[637,206,133],[559,234,61],[262,236,107],[193,222,99]])pine(x,y,h,night,'#123149')
  for(let i=0;i<56;i++){
    const x=245+rnd(393),y=153+rnd(100)
    if(x>338&&x<408&&y<220)continue
    glow(x,y,4,'#acf87a63')
    box(x,y,1,1,pick([gold,'#a7efe0','#93e49f']))
  }
  for(let i=0;i<100;i++){
    const x=259+rnd(100),y=8+rnd(100)
    box(x,y,1,1,pick(['#fffff56b','#d5faff35','#5bbdde56']))
  }
  const shade=g.createLinearGradient(0,0,356,0)
  shade.addColorStop(0,'#071323fe');shade.addColorStop(.52,'#071323dc');shade.addColorStop(.76,'#071323b2');shade.addColorStop(1,'#07132300')
  box(0,0,356,300,shade)
  for(let i=0;i<38;i++)box(9+rnd(239),6+rnd(95),1,1,pick(['#e4faff34','#91bdec2f','#9ce6ff20']))
  box(0,209,640,91,grad(209,300,[0,'#07132300'],[.65,'#071323d9'],[1,'#071323']))
}
