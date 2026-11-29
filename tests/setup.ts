// Node >= 25 expose un localStorage natif indéfini qui masque celui de jsdom : on fournit un stockage en mémoire.
class MemoryStorage{
  private m=new Map<string,string>()
  get length(){return this.m.size}
  key(i:number){return[...this.m.keys()][i]??null}
  getItem(k:string){return this.m.get(k)??null}
  setItem(k:string,v:string){this.m.set(k,String(v))}
  removeItem(k:string){this.m.delete(k)}
  clear(){this.m.clear()}
}
if(typeof window!=='undefined'&&!window.localStorage)
  Object.defineProperty(globalThis,'localStorage',{value:new MemoryStorage(),configurable:true,writable:true})
