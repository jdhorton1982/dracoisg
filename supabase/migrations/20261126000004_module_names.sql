-- Match app names to the Draco Industrial design system's naming table.
update public.modules set name = v.name from (values
  ('hotpass', 'Hot Pass QC'), ('sparky', 'Sparky QC'), ('millwright', 'Millwright QC'),
  ('turnaround', 'Turnaround QC'), ('codeshop', 'CodeShop QC'), ('greentag', 'GreentagQC'),
  ('groundworks', 'GroundworkQC'), ('submittalhq', 'SubmittalHQ')
) as v(key, name) where modules.key = v.key;
