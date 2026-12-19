-- Reposições do Drive com limite: um original que falha 5 vezes seguidas fica `failed` (visível no
-- get_status) em vez de repetir para sempre. Só se acrescenta o estado ao CHECK da migração 0019.
alter table sistema.drive_inbox_file drop constraint drive_inbox_file_state_check;
alter table sistema.drive_inbox_file add constraint drive_inbox_file_state_check
  check (state in ('pending', 'done', 'duplicate', 'gone', 'restore', 'restored', 'failed'));
