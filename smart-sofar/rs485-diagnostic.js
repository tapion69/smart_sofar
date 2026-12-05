"use strict";

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let b = 0; b < 8; b++) crc = (crc & 1) ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}
function request(slave, addr, quantity) {
  const b = [slave, 3, addr >>> 8, addr & 255, quantity >>> 8, quantity & 255];
  const crc = crc16(b);
  return [...b, crc & 255, crc >>> 8];
}
function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, "0").toUpperCase()).join(" "); }
function inspect(bytes, tx, slave, qty) {
  let echo = false, foreign = false;
  for (let i = 0; i < bytes.length; i++) {
    if (tx.every((v, j) => bytes[i+j] === v)) { echo = true; i += tx.length - 1; continue; }
    if (i + 5 > bytes.length) continue;
    const fc = bytes[i+1];
    const len = fc === 0x83 ? 5 : fc === 3 ? 5+bytes[i+2] : 0;
    if (!len || i+len>bytes.length) continue;
    const frame = bytes.slice(i,i+len);
    const crc = crc16(frame.slice(0,-2));
    if (frame[len-2] !== (crc&255) || frame[len-1] !== (crc>>>8)) continue;
    if (frame[0] !== slave) { foreign = true; continue; }
    if (fc === 0x83) return "EXCEPTION Modbus CRC OK, code=0x"+frame[2].toString(16);
    if (frame[2] !== 2*qty) continue;
    const values=[]; for (let j=3;j<len-2;j+=2) values.push(frame[j]*256+frame[j+1]);
    return "RESPONSE OK CRC OK registers="+values.join(",");
  }
  if (!bytes.length) return "NO RX: aucun octet recu";
  if (foreign) return "RX: trame CRC OK avec une autre adresse";
  if (echo && bytes.length === tx.length) return "ECHO ONLY: requete renvoyee sans reponse";
  return "RX: octets recus mais aucune reponse FC03 valide (CRC, format ou adresse)";
}
module.exports={crc16,request,inspect,hex};

async function main() {
  const {createRequire}=require("module");
  const load=createRequire("/opt/node_modules/node-red-node-serialport/package.json");
  const lib=load("serialport");
  const SerialPort=lib.SerialPort||lib;
  const path=process.env.INV1_SERIAL_PORT;
  const baudRate=Number(process.env.INV1_MODBUS_BAUDRATE||9600);
  const slave=Number(process.env.INV1_MODBUS_SLAVE_ID||1);
  if (!path || !Number.isInteger(slave) || slave<1 || slave>247 || !Number.isInteger(baudRate) || baudRate<=0) throw new Error("configuration serie invalide");
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const port=new SerialPort({path,baudRate,dataBits:8,stopBits:1,parity:"none",autoOpen:false,lock:true});
  const call=(method,...args)=>new Promise((resolve,reject)=>port[method](...args,err=>err?reject(err):resolve()));
  let rx=[],collecting=false;
  port.on("data",chunk=>{if(collecting){rx.push(...chunk); if(rx.length>4096)rx=rx.slice(-4096);}});
  port.on("error",err=>console.error("[RS485 RAW] serial error: "+err.message));
  console.log("[RS485 RAW] "+path+" baud="+baudRate+" slave="+slave+" 8N1 FC03 only");
  await call("open");
  try {
    await sleep(350);
    for(const addr of [0x0404,0x0608,0x0404,0x0608]){
      await call("flush");rx=[];collecting=true;
      const tx=request(slave,addr,1);
      console.log("[RS485 RAW] TX "+hex(tx)+" addr=0x"+addr.toString(16));
      await call("write",Buffer.from(tx));
      await call("drain");
      await sleep(1800);
      collecting=false;
      console.log("[RS485 RAW] RX "+(rx.length?hex(rx):"(empty)"));
      console.log("[RS485 RAW] "+inspect(rx,tx,slave,1));
      await sleep(250);
    }
  } finally {collecting=false;if(port.isOpen)await call("close");}
  console.log("[RS485 RAW] Diagnostic termine; port libere.");
}
if(require.main===module)main().catch(err=>{console.error("[RS485 RAW] "+err.message);process.exitCode=1;});
