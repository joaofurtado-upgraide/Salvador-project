-- O histórico de mudanças de suplementos só acrescenta (nunca se altera), como o audit_log.
revoke update on factos.supplement_change from hh_app;
