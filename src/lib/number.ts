/** Lit un nombre positif saisi à la française (« 1 250,50 ») ou avec un point.
 *  Retourne null si la saisie est vide ou ambiguë : ne jamais la remplacer par 0. */
export function parseDecimal(input:string):number|null{
  const normalized=input.replace(/\s/g,'').replace(',','.')
  if(!/^(\d+\.?\d*|\.\d+)$/.test(normalized))return null
  const value=Number(normalized)
  return Number.isFinite(value)?value:null
}
