// Offline shared EIP-712 vector for T-C-40 / SDK T-K-01; uses the installed viem.
import { hashTypedData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { writeFileSync } from 'node:fs';
const domain = {name: 'AgentCard Invoice', version: '1', chainId: 44005,
  verifyingContract: '0x1111111111111111111111111111111111111111'};
const types = {Invoice: [
  {name:'supplierId',type:'uint256'}, {name:'payee',type:'address'},
  {name:'token',type:'address'}, {name:'amount',type:'uint256'},
  {name:'payerVault',type:'address'}, {name:'referenceHash',type:'bytes32'},
  {name:'issuedAt',type:'uint64'}, {name:'dueAt',type:'uint64'}, {name:'documentHash',type:'bytes32'}]};
const message = { supplierId: '7', payee: '0x2222222222222222222222222222222222222222',
  token: '0x456569838f1d43009A91ebA4263147Afd7233483', amount: '320000000',
  payerVault: '0x3333333333333333333333333333333333333333',
  referenceHash: '0x'+'44'.repeat(32), issuedAt: '1794312000', dueAt: '1794398400', documentHash:'0x'+'55'.repeat(32)};
const account = privateKeyToAccount('0x'+(0xA11CEn).toString(16).padStart(64,'0')); // fixture key ONLY
const typedData = {domain,types,primaryType:'Invoice',message};
const digest = hashTypedData(typedData);
const signature = await account.signTypedData(typedData);
const fixture = {...typedData, signer:account.address, digest, signature};
writeFileSync(new URL('invoice-eip712.json',import.meta.url), JSON.stringify(fixture,null,2)+'\n');
writeFileSync(new URL('InvoiceVector.sol',import.meta.url), `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;
// Generated from invoice-eip712.json by generate-invoice-vector.mjs (viem).
library InvoiceVector {
    bytes32 internal constant DIGEST = ${digest};
    bytes internal constant SIGNATURE = hex"${signature.slice(2)}";
}
`);
console.log('Shared vector:', digest);
