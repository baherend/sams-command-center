begin;
select plan(1);

select hasnt_function('private', 'crdc_can_assign_staff_to_service', 'orphan assignment helper is removed');

select * from finish();
rollback;