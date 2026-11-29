/** Nombre positif saisi à la française (« 7,5 », « 1 200,50 »). Retourne null si illisible : jamais 0 par défaut. */
export function parseDecimal(s:string):number|null{
  const t=s.replace(/\s/g,'').replace(',','.')
  return /^\d+(\.\d+)?$/.test(t)?Number(t):null
}
/** Quantité entière positive. Retourne null si illisible. */
export function parseQty(s:string):number|null{
  const t=s.trim()
  return /^\d+$/.test(t)?Number(t):null
}
