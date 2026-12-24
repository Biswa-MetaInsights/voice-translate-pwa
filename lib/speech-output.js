// Spoken-form preparation only. Never use this for recognition, translation,
// displayed transcripts or saved conversation text.
const arabicUnits=['صفر','واحد','اثنان','ثلاثة','أربعة','خمسة','ستة','سبعة','ثمانية','تسعة'];
const arabicTeens=['عشرة','أحد عشر','اثنا عشر','ثلاثة عشر','أربعة عشر','خمسة عشر','ستة عشر','سبعة عشر','ثمانية عشر','تسعة عشر'];
const arabicTens=['','','عشرون','ثلاثون','أربعون','خمسون','ستون','سبعون','ثمانون','تسعون'];
const arabicHundreds=['','مئة','مئتان','ثلاثمئة','أربعمئة','خمسمئة','ستمئة','سبعمئة','ثمانمئة','تسعمئة'];
function belowThousand(n){
  if(n<10)return arabicUnits[n];
  if(n<20)return arabicTeens[n-10];
  if(n<100)return (n%10?arabicUnits[n%10]+' و':'')+arabicTens[Math.floor(n/10)];
  return arabicHundreds[Math.floor(n/100)]+(n%100?' و'+belowThousand(n%100):'');
}
function integerWords(digits){
  // Preserve every digit in leading-zero and long identifiers. BigInt also
  // avoids rounding large values before they are turned into speech.
  if(digits.length>12||digits.length>1&&digits.startsWith('0'))return [...digits].map(d=>arabicUnits[Number(d)]).join(' ');
  let value=BigInt(digits);
  if(value===0n)return arabicUnits[0];
  const parts=[];
  for(const [scale,singular,dual,plural] of [
    [1000000000n,'مليار','ملياران','مليارات'],[1000000n,'مليون','مليونان','ملايين'],[1000n,'ألف','ألفان','آلاف']
  ]){
    const count=Number(value/scale);value%=scale;
    if(count)parts.push(count===1?singular:count===2?dual:belowThousand(count)+' '+(count<11?plural:singular));
  }
  if(value)parts.push(belowThousand(Number(value)));
  return parts.join(' و');
}
const arabicDigit=c=>String(c.charCodeAt(0)-(c<='٩'?0x660:0x6f0));

function preparePassage(input){
  const arabic=/[\u0621-\u064a\u0660-\u0669\u06f0-\u06f9]/u.test(input);
  let text=input.replace(/[٠-٩۰-۹]/gu,arabicDigit);
  text=text.replace(/<\//gu,arabic?'< شرطة مائلة ':'< slash ');
  // Speak the literal syntax instead of passing executable speech controls.
  // This also handles unknown/new tag names without a fragile allowlist.
  const symbols=arabic?{'[':'قوس مربع مفتوح',']':'قوس مربع مغلق','<':'أصغر من','>':'أكبر من'}:
    {'[':'open square bracket',']':'close square bracket','<':'less than','>':'greater than'};
  text=text.replace(/[\[\]<>]/gu,c=>' '+symbols[c]+' ');
  const currencies=arabic?{AED:'درهم إماراتي',SAR:'ريال سعودي',USD:'دولار أمريكي',EUR:'يورو',GBP:'جنيه إسترليني'}:
    {AED:'UAE dirhams',SAR:'Saudi riyals',USD:'US dollars',EUR:'euros',GBP:'British pounds'};
  text=text.replace(/(?<![\p{L}_])(AED|SAR|USD|EUR|GBP)(?![\p{L}_])/giu,code=>' '+currencies[code.toUpperCase()]+' ');
  if(arabic)text=text.replace(/(?<![\p{L}_])(AM|PM)(?![\p{L}_])/giu,(code,_,offset,source)=>
    (/\d/u.test(source[offset-1]||'')?' ':'')+(code.toUpperCase()==='AM'?'صباحًا':'مساءً'));
  // In Arabic/mixed speech, spell out unambiguous numeric tokens. Leave
  // identifiers such as A150 intact. Do not infer the order of slash dates,
  // interpret colons as a time rather than a ratio, or change existing words.
  if(arabic)text=text.replace(/(?<![\p{L}\p{N}_.])([+-]?)((?:\d{1,3}(?:[,٬]\d{3})+|\d+)(?:[.٫]\d+)?)(?![\p{L}\p{N}_]|\.\d)/gu,(_,sign,number)=>{
    const [whole,fraction]=number.replace(/[,٬]/gu,'').split(/[.٫]/u);
    return (sign==='-'?'ناقص ':sign==='+'?'زائد ':'')+integerWords(whole)+(fraction?' فاصلة '+[...fraction].map(d=>arabicUnits[Number(d)]).join(' '):'');
  });
  if(arabic)text=text.replace(/[%٪]/gu,' بالمئة ');
  return text.replace(/[ \t]+/gu,' ').trim();
}

export function prepareSpeechText(input){
  // Exports separate original/translated passages with blank lines. Select
  // spoken forms per passage so English numbers and delimiter names do not
  // switch to Arabic just because an earlier paragraph contains Arabic.
  return input.split(/(\n[\t ]*\n)/u).map(part=>/^\n[\t ]*\n$/u.test(part)?part:preparePassage(part)).join('');
}
