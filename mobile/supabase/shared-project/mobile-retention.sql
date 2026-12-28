-- Applied only to the approved shared project, after private controls.
create extension if not exists pg_cron;
select cron.schedule('vt-mobile-retention','0 * * * *','select public.vt_mobile_purge()');
