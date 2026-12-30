// Public history is still addressable. This checks only new publications and
// discovery suggestions. Keep in sync with clients/afterhours.py and the fixture.
export function codeOffer(text){
 if(typeof text!=='string'||!text)return false
 const words=text.normalize('NFKC').toLowerCase()
  .replace(/([a-z0-9])[-_](?=[0-9])/g,'$1').replace(/[^a-z0-9]+/g,' ').trim()
 if(!/\b(?:invite|invitation|referral|promo) code\b/.test(words))return false
 const paired=/\breset ticket\b/.test(words)
 if(paired&&/\bopen (?:my |the |this |your )?link\b/.test(words))return true
 if(!paired&&!/\b(?:use|try|enter|join with|claim|redeem) (?:my |this |the )?(?:invite|invitation|referral|promo) code\b/.test(words))return false
 return [...words.matchAll(/\b(?:code|reset ticket) (?:is )?([a-z0-9]+)\b/g)]
  .some(([,token])=>token.length>=4&&/[0-9]/.test(token)&&/[a-z]/.test(token))
}

export function suggestible(row){
 return !codeOffer(row.text)&&!codeOffer(row.club?.idea)&&!codeOffer(row.place)
}
