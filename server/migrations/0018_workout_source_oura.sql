-- Iteração 4 (D1): a Oura também tem treinos (endpoint workout); a origem passa a poder ser 'oura'.
alter table factos.workout drop constraint workout_source_check;
alter table factos.workout
  add constraint workout_source_check check (source in ('whoop', 'oura'));
