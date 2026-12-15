-- Sinal impresso pelo laboratório (H/L) e a regra única de "fora da referência".
alter table factos.lab_marker
  add column lab_flag text check (lab_flag in ('H', 'L'));

-- Mesma regra que refStatus (src/domain/markers/ref-status.ts): referência numérica primeiro
-- (com comparador: "< x" só decide se x já está abaixo de ref_low; "> x" se já está acima de
-- ref_high); sem referência numérica nenhuma, vale o sinal impresso; senão unknown.
create function factos.ref_status(
  value numeric, low numeric, high numeric, comparator text, lab_flag text
) returns text
  language sql immutable parallel safe
as $$
  select case
    when low is null and high is null then
      case lab_flag when 'H' then 'high' when 'L' then 'low' else 'unknown' end
    when value is null then 'unknown'
    when comparator = '<' then case when low is not null and value < low then 'low' else 'unknown' end
    when comparator = '>' then case when high is not null and value > high then 'high' else 'unknown' end
    when low is not null and value < low then 'low'
    when high is not null and value > high then 'high'
    else 'normal'
  end
$$;

revoke all on function factos.ref_status(numeric, numeric, numeric, text, text) from public;
grant execute on function factos.ref_status(numeric, numeric, numeric, text, text) to hh_app;
