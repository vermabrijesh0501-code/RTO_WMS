const maskSyntax=/^(?:[A-Z0-9]{1,10}:)?[A9X]{1,20}$/;
export function validAWBMask(mask){
 return typeof mask==='string'&&maskSyntax.test(mask)&&mask.replace(':','').length>=8&&mask.replace(':','').length<=20;
}
export function awbMaskRegex(pattern){
 if(!validAWBMask(pattern))throw Error('Use A for a letter, 9 for a digit, X for either, and optional literal prefix before colon (8–20 total characters).');
 const [prefix,mask]=pattern.includes(':')?pattern.split(':'):['',pattern];
 return new RegExp('^'+prefix+[...mask].map(c=>c==='A'?'[A-Z]':c==='9'?'[0-9]':'[A-Z0-9]').join('')+'$');
}
export function awbIssue(value,patterns=[]){
 const code=String(value??'').trim().toUpperCase();
 if(code.length<8||code.length>20)return 'AWB must contain 8–20 characters.';
 if(!/^[A-Z0-9]+$/.test(code))return 'Only letters A–Z and digits 0–9 are allowed.';
 if(patterns.length&&!patterns.some(p=>validAWBMask(p)&&awbMaskRegex(p).test(code)))return 'AWB does not match the selected courier format. Scan the correct shipping label.';
 return '';
}
export function parseAWBMasks(text){
 const masks=[...new Set(String(text??'').toUpperCase().split(/[\s,;]+/).filter(Boolean))];
 if(masks.length>40||masks.some(p=>!validAWBMask(p)))throw Error('Maximum 40 rules. Each rule must have 8–20 characters; use A, 9, X and optional prefix.');
 return masks;
}
