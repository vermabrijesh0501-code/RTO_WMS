-- Enable only after compatible frontend release and historical review.
alter table public.rto_lite_masters alter column awb_validation_active set default true;
update public.rto_lite_masters set awb_validation_active=true where kind='courier' and not awb_validation_active;
