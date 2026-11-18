/**
 * Point d'entrée unique des ABI pour l'interface. Le fichier source est généré
 * (sdk/src/abis.ts, `npm run abi`) et ne doit pas être modifié à la main.
 */
import { erc20Abi, type Abi, type AbiItem } from 'viem';
import { agentVaultAbi, invoiceRegistryAbi, serviceRegistryAbi, supplierRegistryAbi } from '../../../sdk/src/abis';

export { agentVaultAbi, invoiceRegistryAbi, serviceRegistryAbi, supplierRegistryAbi, erc20Abi };

/** Erreurs standard OpenZeppelin ERC-20 (draft-IERC6093), utiles pour décoder un échec de transfert. */
const erc20Errors = [
  { type: 'error', name: 'ERC20InsufficientBalance', inputs: [{ name: 'sender', type: 'address' }, { name: 'balance', type: 'uint256' }, { name: 'needed', type: 'uint256' }] },
  { type: 'error', name: 'ERC20InsufficientAllowance', inputs: [{ name: 'spender', type: 'address' }, { name: 'allowance', type: 'uint256' }, { name: 'needed', type: 'uint256' }] },
] as const;

/** Union dédupliquée de toutes les erreurs personnalisées connues. */
export const allErrorsAbi: Abi = (() => {
  const seen = new Set<string>();
  const out: AbiItem[] = [];
  for (const abi of [agentVaultAbi, supplierRegistryAbi, invoiceRegistryAbi, serviceRegistryAbi, erc20Errors] as readonly (readonly AbiItem[])[]) {
    for (const item of abi) {
      if (item.type !== 'error') continue;
      const key = `${item.name}(${item.inputs.map((i) => i.type).join(',')})`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out as Abi;
})();
