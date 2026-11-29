-- À exécuter APRÈS 006 : une quantité négative permettait à un technicien d'AUGMENTER son stock
create or replace function use_stock(item uuid,n int) returns void language plpgsql security definer set search_path=public as $$
begin
  if n is null or n<=0 then raise exception 'La quantité utilisée doit être positive'; end if;
  update stock_items set qty=greatest(qty-n,0) where id=item and assigned_to=auth.uid();
end $$;
