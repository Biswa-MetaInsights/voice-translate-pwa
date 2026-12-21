import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSpeechText} from '../lib/speech-output.js';

const cases=[
 ['0','صفر'],['1','واحد'],['2','اثنان'],['9','تسعة'],['10','عشرة'],['11','أحد عشر'],['12','اثنا عشر'],
 ['15','خمسة عشر'],['19','تسعة عشر'],['20','عشرون'],['21','واحد وعشرون'],['30','ثلاثون'],['50','خمسون'],['51','واحد وخمسون'],
 ['99','تسعة وتسعون'],['100','مئة'],['101','مئة وواحد'],['150','مئة وخمسون'],['151','مئة وواحد وخمسون'],
 ['200','مئتان'],['250','مئتان وخمسون'],['999','تسعمئة وتسعة وتسعون'],['1000','ألف'],['1001','ألف وواحد'],
 ['1050','ألف وخمسون'],['2000','ألفان'],['3000','ثلاثة آلاف'],['10000','عشرة آلاف'],['11000','أحد عشر ألف'],
 ['100000','مئة ألف'],['1000000','مليون'],['2000000','مليونان'],['3000000','ثلاثة ملايين'],['1000000000','مليار'],
 ['999999999999','تسعمئة وتسعة وتسعون مليار وتسعمئة وتسعة وتسعون مليون وتسعمئة وتسعة وتسعون ألف وتسعمئة وتسعة وتسعون'],
 ['00150','صفر صفر واحد خمسة صفر'],['050','صفر خمسة صفر'],['12345678901234567890','واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة صفر واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة صفر'],
 ['150.50','مئة وخمسون فاصلة خمسة صفر'],['0.05','صفر فاصلة صفر خمسة'],['1,250.50','ألف ومئتان وخمسون فاصلة خمسة صفر'],
 ['١٬٢٥٠٫٥٠','ألف ومئتان وخمسون فاصلة خمسة صفر'],['۱۵۰','مئة وخمسون'],['-15','ناقص خمسة عشر'],['+15','زائد خمسة عشر']
];
for(const [digits,words] of cases)test(`Arabic speech retains numeric value for ${digits}`,()=>{
  assert.equal(prepareSpeechText('القيمة '+digits),'القيمة '+words);
});
test('150, 51 and 50 remain distinct at the exact original failure site',()=>{
  const source='Sara سارة: 150 AED، 10:30 AM، الخميس. Please do not change these details.';
  assert.equal(prepareSpeechText(source),'Sara سارة: مئة وخمسون درهم إماراتي ، عشرة:ثلاثون صباحًا، الخميس. Please do not change these details.');
  assert.match(prepareSpeechText('الرسوم ١٥٠ وليست ٥١ أو ٥٠.'),/مئة وخمسون وليست واحد وخمسون أو خمسون\./);
});
test('literal English and Arabic control syntax cannot reach the provider as commands',()=>{
  for(const input of ['Read [pause] and <whisper>quiet</whisper>.','قل [laugh] ثم <singing>سلام</singing>.','Unknown [future-tag] and <future>words</future>.']){
    const output=prepareSpeechText(input);assert.doesNotMatch(output,/[\[\]<>]/);
    for(const word of input.match(/pause|whisper|quiet|laugh|singing|سلام|future-tag|future|words/g)||[])assert.ok(output.includes(word));
  }
  assert.equal(prepareSpeechText('[pause]'),'open square bracket pause close square bracket');
  assert.equal(prepareSpeechText('<whisper>quiet</whisper>'),'less than whisper greater than quiet less than slash whisper greater than');
});
test('spoken-form changes keep negations, names, quotations and input strings intact',()=>{
  const input='لا تلغوا موعد سارة. الرسوم 150 AED وليست 50 AED. "لا تغيروا الموعد".';
  const result=prepareSpeechText(input);
  assert.equal(input,'لا تلغوا موعد سارة. الرسوم 150 AED وليست 50 AED. "لا تغيروا الموعد".');
  assert.ok(result.includes('لا تلغوا موعد سارة.'));assert.ok(result.includes('وليست خمسون'));assert.ok(result.includes('"لا تغيروا الموعد".'));
});
test('English numbers stay unchanged and Arabic decimals retain fractional zeros',()=>{
  assert.equal(prepareSpeechText('150, not 51. Thursday at 10:30 AM. USD 15.50.'),'150, not 51. Thursday at 10:30 AM. US dollars 15.50.');
  assert.equal(prepareSpeechText('نسبة ١٥٪، مبلغ 150.050 AED.'),'نسبة خمسة عشر بالمئة ، مبلغ مئة وخمسون فاصلة صفر خمسة صفر درهم إماراتي .');
});
test('identifiers and slash date order are not interpreted as amounts or a chosen locale',()=>{
  const result=prepareSpeechText('المرجع A150 و v1.5، التاريخ 04/01/2027.');
  assert.ok(result.includes('A150 و v1.5'));assert.ok(result.includes('صفر أربعة/صفر واحد/ألفان وسبعة وعشرون.'));
});
test('spelled Arabic and non-Arabic scripts without these symbols stay unchanged',()=>{
  for(const s of ['مية وخمسين درهم، مب خمسين.','مئة وخمسون درهمًا.','Bonjour à tous.','你好，欢迎。'])assert.equal(prepareSpeechText(s),s);
});
test('all values 0–999 have identical spoken forms across the three digit systems',()=>{
  for(let n=0;n<1000;n++){
    const digits=String(n),expected=prepareSpeechText('المبلغ '+digits+' AED.');
    for(const alphabet of ['٠١٢٣٤٥٦٧٨٩','۰۱۲۳۴۵۶۷۸۹']){
      const localized=[...digits].map(d=>alphabet[Number(d)]).join('');
      assert.equal(prepareSpeechText('المبلغ '+localized+' AED.'),expected,String(n));
    }
  }
});
test('clock suffixes and currency codes also work without a separating space',()=>{
  assert.equal(prepareSpeechText('الموعد 10:30AM، الرسوم 150AED.'),'الموعد عشرة:ثلاثون صباحًا، الرسوم مئة وخمسون درهم إماراتي .');
  assert.equal(prepareSpeechText('الموعد ١١:٣٠PM وليس ١٠:٣٠AM.'),'الموعد أحد عشر:ثلاثون مساءً وليس عشرة:ثلاثون صباحًا.');
  assert.equal(prepareSpeechText('مرجع SPAM150 و EXAMPLE.'),'مرجع SPAM150 و EXAMPLE.');
});
test('bilingual MP3 passages keep English numbers and delimiter names in English',()=>{
  const source='الرسوم 150 AED.\n\nThe fee is 150 AED, not 51. Read [pause].\n\nالكلمة [pause].';
  const [arabic,english,literalArabic]=prepareSpeechText(source).split('\n\n');
  assert.equal(arabic,'الرسوم مئة وخمسون درهم إماراتي .');
  assert.equal(english,'The fee is 150 UAE dirhams , not 51. Read open square bracket pause close square bracket .');
  assert.equal(literalArabic,'الكلمة قوس مربع مفتوح pause قوس مربع مغلق .');
});
