/** Numéro suivant : basé sur le plus grand numéro déjà utilisé, pas sur le nombre de factures. */
export function nextInvoiceNumber(existing:readonly string[],year:number):string{
  const last=existing.reduce((max,n)=>Math.max(max,Number(/-(\d+)$/.exec(n)?.[1]??0)),0)
  return `F-${year}-${String(last+1).padStart(4,'0')}`
}
