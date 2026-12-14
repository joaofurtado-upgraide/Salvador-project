-- Suplementos por voz: novos tipos de mudança (comida, lembrete) e versões que podem fechar no
-- mesmo dia em que abriram (parar um suplemento no dia em que começou).
alter table factos.supplement_change drop constraint supplement_change_change_type_check;
alter table factos.supplement_change add constraint supplement_change_change_type_check
  check (change_type in ('start', 'dose', 'time', 'form', 'food', 'reminder', 'stop', 'resume'));

alter table factos.supplement_version drop constraint supplement_version_check;
alter table factos.supplement_version add constraint supplement_version_check
  check (valid_to is null or valid_to >= valid_from);
