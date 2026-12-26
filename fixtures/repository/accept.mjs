// Coordinator-owned acceptance suite. This directory is not copied into repair workspaces.
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const root=process.argv[2];
const {total}=await import(pathToFileURL(join(root,'src/price.mjs')));
const {label}=await import(pathToFileURL(join(root,'src/receipt.mjs')));
const cases=[
 ['quantity-zero','Zero quantity costs zero',()=>total(10,0),0],
 ['quantity-one','One item costs its unit price',()=>total(10,1),10],
 ['quantity-two','Two $10 items cost $20',()=>total(10,2),20],
 ['rounding','Round the extended price to cents',()=>total(1.255,2),2.51],
 ['free-item','Free items stay free',()=>total(0,2),0],
 ['receipt-zero','A zero receipt shows USD 0',()=>label(0),'USD 0'],
 ['receipt-total','Receipt matches charged amount',()=>label(20),'USD 20'],
 ['receipt-cents','Receipt preserves cents',()=>label(2.51),'USD 2.51'],
];
console.log(JSON.stringify({checks:cases.map(([id,name,read,expected])=>{const observed=read();return {id,name,passed:observed===expected,detail:`Expected ${expected}, observed ${observed}`};})}));
