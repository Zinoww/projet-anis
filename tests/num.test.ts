import {describe,it,expect} from 'vitest'
import {parseDecimal,parseQty} from '../src/lib/num'
describe('nombres saisis à la française',()=>{
  it('accepte la virgule, le point et les espaces de milliers',()=>{
    expect(parseDecimal('7,5')).toBe(7.5);expect(parseDecimal('7.5')).toBe(7.5);expect(parseDecimal('1200,50')).toBe(1200.5)
    expect(parseDecimal('1 200,50')).toBe(1200.5);expect(parseDecimal('1 200')).toBe(1200);expect(parseDecimal(' 0 ')).toBe(0)})
  it('refuse ce qui est illisible au lieu de renvoyer 0',()=>{
    for(const s of['','abc','7,5h','1,2,3','1.200,50','-3','1e3','Infinity'])expect(parseDecimal(s)).toBeNull()})
  it('quantités : entiers uniquement',()=>{
    expect(parseQty('12')).toBe(12);expect(parseQty(' 0 ')).toBe(0);for(const s of['','2,5','-1','abc'])expect(parseQty(s)).toBeNull()})
})
