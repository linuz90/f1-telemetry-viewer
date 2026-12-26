import * as T from "three";

/** A single monochrome print for every team. Mipmaps filter the lettering
 * with distance, and a second wheel face holds the exposure at speed. */
export function transfers() {
  const page = document.createElement("canvas");
  page.width = page.height = 1024;
  const c = page.getContext("2d")!;
  c.fillStyle = "black";
  c.fillRect(0, 0, 1024, 1024);
  c.fillStyle = "white";
  c.textAlign = "center";
  c.textBaseline = "middle";
  function label(
    text: string,
    x: number,
    y: number,
    width: number,
    size: number,
  ) {
    c.save();
    c.font = `900 ${size}px Arial, sans-serif`;
    c.translate(x, y);
    c.transform(1, 0, -0.19, 1, 0, 0);
    c.scale(width / c.measureText(text).width, 1);
    c.lineWidth = size * 0.026;
    c.strokeStyle = "white";
    c.strokeText(text, 0, 0);
    c.fillText(text, 0, 0);
    c.restore();
  }
  label("LAP TELEMETRY", 512, 83, 922, 139);
  label("PNG", 175, 234, 281, 140);
  label("MOTORSPORT", 693, 234, 562, 79);
  for (let i = 0; i < 10; i++) label(String(i), 62 + i * 100, 407, 74, 175);
  c.translate(256, 768);
  // Ten pairs of magnesium spokes, with turned shoulders catching the sky.
  for (let i = 0; i < 10; i++) {
    c.rotate(Math.PI / 5);
    for (const sign of [-1, 1]) {
      c.save();
      c.scale(sign, 1);
      const shade = c.createLinearGradient(0, -38, 0, -151);
      for (const [at, col] of [
        [0, "#454545"],
        [0.23, "#c0c0c0"],
        [0.84, "#808080"],
        [1, "#353535"],
      ] as const)
        shade.addColorStop(at, col);
      c.fillStyle = shade;
      c.beginPath();
      c.moveTo(-2, -33);
      c.lineTo(13, -35);
      c.lineTo(24, -131);
      c.lineTo(33, -151);
      c.lineTo(12, -151);
      c.closePath();
      c.fill();
      c.strokeStyle = "#eeeeee";
      c.lineWidth = 1.6;
      c.stroke();
      c.restore();
    }
  }
  // Lettering follows the mould. A small gap either side leaves the band legible.
  for (let i = 0; i < 2; i++) {
    c.rotate(Math.PI);
    c.fillStyle = "white";
    c.strokeStyle = "white";
    c.lineWidth = 7;
    c.beginPath();
    c.arc(0, 0, 198, -0.91, 0.91);
    c.stroke();
    // Letters all as wide, and true of slicks and wets alike.
    const text = "TRACK";
    for (let j = 0; j < text.length; j++) {
      c.save();
      c.rotate((j - (text.length - 1) / 2) * 0.185);
      label(text[j], 0, -197, 28, 47);
      c.restore();
    }
  }
  c.translate(512, 0);
  for (const [r, w, shade] of [
    [97, 104, 39],
    [50, 15, 90],
    [62, 3, 118],
    [87, 27, 64],
    [105, 3, 96],
    [139, 7, 92],
    [151, 4, 125],
    [198, 25, 53],
    [198, 6, 185],
  ]) {
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.strokeStyle = `rgb(${shade} ${shade} ${shade})`;
    c.lineWidth = w;
    c.stroke();
  }
  const map = new T.CanvasTexture(page);
  map.flipY = false;
  map.anisotropy = 4;
  return map;
}

export const LIVERY = `
 uniform sampler2D printMap;
 uniform float pattern,number_;
 uniform bool dallara;
 uniform vec3 compound;
 uniform vec2 spin,blur;
 const vec3 graphite=vec3(.008,.010,.015), chalk=vec3(.8,.83,.85);
 float line(float d,float w){
   float aa=max(fwidth(d),.0001);
   return clamp((w-abs(d))/aa+.5,0.,min(1.,2.*w/aa));
 }
 float decal(vec2 p,vec2 origin,vec2 size){
   vec2 at=(origin+(p+.5)*size)/1024.;
   float ink=texture2D(printMap,at).r;
   return max(abs(p.x),abs(p.y))<.5?ink:0.;
 }
 float word(vec2 p){return decal(p,vec2(0.),vec2(1024.,156.));}
 float png(vec2 p){return decal(p,vec2(0.,158.),vec2(350.,148.));}
 float numberAt(vec2 p){
   if(number_<0.)return 0.;
   float first=floor(number_*.1), second=mod(number_,10.);
   vec2 size=vec2(100.,180.);
   if(first<.5)return decal(p,vec2(12.+second*100.,311.),size);
   return decal(p+vec2(.45,0.),vec2(12.+first*100.,311.),size)+decal(p-vec2(.45,0.),vec2(12.+second*100.,311.),size);
 }
 vec3 livery(vec3 pos,vec3 normal_,vec3 team){
   float x=abs(pos.x),y=pos.y,z=pos.z;
   float signX=sign(pos.x);
   float outer=step(0.,signX*normal_.x);
   float lum=dot(team,vec3(.2126,.7152,.0722));
   vec3 ink=lum>.26?graphite:chalk;
   vec3 trim=lum<.06?vec3(.26,.32,.38):mix(team,graphite,.93);
   vec3 accent=lum<.06?vec3(.88,.16,.025):chalk;
   float variant=pattern-1.;
   vec3 stripe=lum<.06?accent:mix(team,chalk,.29);
   vec3 base=team;
   if(z<-1.05){
     if(z<-2.64&&x>.19){
       // The front flap and the outer faces of the endplates.
       if(x>.875){
         float lip=y-.111-.079*(z+3.12);
         base=mix(graphite,team,smoothstep(-.003,.003,lip));
         base=mix(base,accent,line(lip-.012,.004));
         base=mix(base,ink,png(vec2((z+3.077)*-signX/.245,(.197-y)/.10))*outer);
       }else{
         base=mix(team,trim,smoothstep(.62,.63,x));
         if(pattern<.5)base=mix(trim,team,smoothstep(.62,.63,x));
         base=mix(base,accent,line(x-.597,.007));
       }
     }else if(x<.32){
       float edge=x-.109-(z+2.7)*(.022+.012*variant);
       base=mix(team,trim,smoothstep(-.003,.003,edge));
       base=mix(base,accent,line(edge+.013,.004));
       base=mix(base,graphite,line(z+2.26,.002)+line(z+1.56,.002));
       base=mix(base,ink,numberAt(vec2(-pos.x/.094,(z+2.77)/-.36)));
       base=mix(base,ink,png(vec2(-pos.x/.17,(z+2.04)/-.142)));
       float hatch=line(length(vec2(x-.057,z+2.235)),.007);
       base=mix(base,graphite,hatch);
       if(pattern>1.5)base=mix(base,ink,line(x-.03,.01)*step(-1.88,z));
     }
   }else if(z>1.21&&(x>.33||z>1.485)){
     if(x>.515||y<.784){
       base=mix(graphite,team,smoothstep(.72,.74,y));
       base=mix(graphite,base,outer);
       base=mix(base,ink,png(vec2((1.51-z)*signX/.301,((dallara?.8:.884)-y)/.10))*outer);
       base=mix(base,accent,line(y-.76-.053*(z-1.6),.007)*outer);
     }else if(y>.7){
       // Reverse the print on the top face, seen in the rear-view camera.
       float t=y+.29*(z-1.6)+.04*(1.-pow(x/.55,2.));
       base=mix(graphite,team,line(x-.478,.043));
       float u=pos.x*sign(-normal_.y);
       if(dallara){
         base=mix(base,chalk,png(vec2(u/.33,(.94-y)/.135)));
       }else{
         float text=pattern<.5?decal(vec2(u/.74,(.936-t)/.158),vec2(366.,158.),vec2(658.,148.)):word(vec2(u/.84,(.934-t)/.14));
         base=mix(base,chalk,text);
       }
     }else base=graphite;
   }else if(z>.11&&y>.648&&x<.31){
     float sweep=y-(dallara?.931:.966)+.225*z-.025*variant;
     base=mix(trim,team,smoothstep(-.003,.003,sweep));
     base=mix(base,accent,line(sweep+.018,.006));
     if(dallara){
       base=mix(base,ink,numberAt(vec2((.776-z)*signX/.107,(.827-y-.245*(z-.776))/.106)));
     }else if(x<.009){
       base=team;
       base=mix(base,ink,numberAt(vec2((1.151-z)*signX/.122,(.863-y)/.152)));
     }
     base=mix(base,lum<.06?graphite:chalk,png(vec2((.441-z)*signX/.275,(.754-y)/.10)));
   }else{
     float sweep=y+.164*z-.353+.024*variant+max(0.,.61-x)*.3;
     sweep+=variant*.09*max(0.,.14-z);
     if(pattern>1.5)sweep+=.055*sin(z*5.);
     base=mix(graphite,team,smoothstep(-.002,.003,sweep));
     base=mix(base,accent,line(sweep-.023,.006));
     base=mix(base,trim,line(sweep-.057,.019));
     if(x>.36){
       base=mix(base,ink,word(vec2((.04-z)*signX/.73,(.501-y-.139*z)/.121)));
       base=mix(base,ink,png(vec2((x-.527)*signX/.159,(z+.456)/.105))*step(.603,y));
       base=mix(base,graphite,line(z-.52+.19*x,.002));
       if(y>.43&&normal_.y>.56&&!dallara){
         float edge=x+.15*z-.588;
         if(pattern<.5){
           base=mix(base,trim,smoothstep(-.003,.002,edge));
           base=mix(base,accent,line(edge+.017,.005));
         }else if(pattern>1.5){
           base=mix(base,stripe,line(edge,.012)+line(edge-.037,.006));
         }
         // Recesses under the trailing edges of the cooling louvres.
         float slot=(z-.26*x+.392)*15.;
         float border=abs(x-.473+.1*z)-.08+.04*z;
         float mask=(1.-smoothstep(-.006,0.,border))*step(.0,slot)*step(slot,9.);
         float blade=fract(slot);
         base=mix(base,graphite,mask*(1.-smoothstep(.15,.55,blade)));
         base+=mask*vec3(.075)*line(blade-.68,.033);
       }
     }
   }
   return base;
 }
 // Wheel coordinates stay attached to the upright, even after the rear pair
 // is welded to the shell. Rotate the print back by the distance rolled.
 vec3 wheel(vec2 yz,float across,float side,inout float rough,inout float metal){
   float r=length(yz);
   vec2 p=mat2(spin.x,spin.y,-spin.y,spin.x)*yz;
   vec2 at=vec2(-p.y*side,-p.x)*.69+vec2(.25,.75);
   float detail=texture2D(printMap,at).r;
   float fast=texture2D(printMap,vec2(.75,.75-r*.69)).r;
   float mark=mix(detail,fast,across<-.5?blur.x:blur.y);
   if(across<-.5){
     // The carbon brake rotor is visible through the gaps at low speed.
     float rotor=line(r-.129,.032);
     float ridge=line(r-.156,.0016)+line(r-.104,.002);
     metal=.63;
     rough=.39-.15*mark;
     return vec3(.009,.011,.014)+vec3(.29,.30,.34)*mark+vec3(.037*rotor+.065*ridge)*(1.-mark);
   }
   float run=1.-smoothstep(.48,.73,across);
   float grooves=line(r-.316,.001)+line(r-.324,.001);
   float grit=(sin(across*28.)*.032+sin(across*85.+sin(across*31.)*4.)*.041+sin(across*225.)*.037)*(1.-smoothstep(.009,.032,fwidth(across)));
   rough=.675-run*(.126+grit*.4);
   vec3 slick=vec3(.016,.016,.018)*(1.+run*(.42+grit*2.)-.27*grooves);
   return mix(slick,compound*.87,mark*step(.25,r)*step(.81,across));
 }
`;
