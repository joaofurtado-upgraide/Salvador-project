-- O que foi dito antes de qualquer conversão (por exemplo, tensão em cmHg: "14/8").
-- Nulo quando não houve conversão.
alter table factos.measurement add column original jsonb;
