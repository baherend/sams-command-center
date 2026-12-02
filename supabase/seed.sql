-- =====================================================================
-- FICTITIOUS sample data for local CRDC portal and dashboard testing only.
-- 400 synthetic researchers, multiple independent thesis/paper requests, and
-- varied request items, payment, status-history, and publication outcomes.
-- No real names, IDs, e-mails or documents. E-mails use @example.test.
-- Dates span 2018 through 2026 to exercise historical reporting and workflows.
-- The generator is seeded for repeatable scenarios. Never apply to sams-dev.
--
-- Three deliberate demo scenarios (synthetic assumptions, NOT findings about the real center),
-- so the analytics and the 30-day target from the center's guide have something to detect:
--   1. Slow service: statistical analysis (STAT_ANALYSIS) takes about 32-52 days.
--   2. Overloaded reviewer: «موظف تجريبي 2» receives about 75% of reviewer items, and their items
--      take up to 8 extra days.
--   3. Season: requests cluster in March-April and October-November, before defense periods.
-- =====================================================================
do $seed_guard$
begin
  if current_setting('crdc.allow_seed', true) is distinct from 'on' then
    raise exception 'Refusing to apply the CRDC synthetic seed: set crdc.allow_seed=on for an explicitly approved local database session';
  end if;

  if exists (
    select 1
    from crdc.researchers r
    where not (
      r.email ~ '^researcher[0-9]{3}@example\.test$'
      and r.full_name ~ '^باحث تجريبي [0-9]{3}$'
      and (
        (r.applicant_type = 'egyptian' and r.national_id ~ '^2[0-9]{13}$' and r.passport_no is null)
        or
        (r.applicant_type = 'foreign' and r.passport_no ~ '^TEST-P-[0-9]{4}$' and r.national_id is null)
      )
    )
  ) then
    raise exception 'Refusing to apply the CRDC synthetic seed: non-synthetic researcher rows already exist';
  end if;
end
$seed_guard$;

begin;
do $$
declare
  rs record; k int; v_req bigint; v_created timestamptz; v_age int; v_paid int; v_pages int;
  v_type text; v_opts text[]; v_opt text; v_optc text; v_svc smallint; v_fee smallint;
  v_items bigint[]; v_item bigint; v_arb_c int; v_ev_s smallint[]; v_ev_d int[]; s4 int; c int; v_pub boolean;
  v_pay bigint; v_cashier uuid; v_staff uuid; v_final smallint; v_seq int := 0; v_pseq int := 0;
  v_journal smallint; v_i int; v_decision text; v_busy uuid; v_other uuid; v_try int;
begin
  perform setseed(0.42);
  insert into crdc.staff_users (full_name, role) values
    ('موظف تجريبي 1','admin'),('موظف تجريبي 2','reviewer'),('موظف تجريبي 3','reviewer'),
    ('موظف تجريبي 4','statistician'),('موظف تجريبي 5','cashier');
  select staff_id into v_cashier from crdc.staff_users where role = 'cashier';
  select staff_id into v_busy from crdc.staff_users where full_name = 'موظف تجريبي 2';
  select staff_id into v_other from crdc.staff_users where full_name = 'موظف تجريبي 3';

  insert into crdc.researchers (full_name, applicant_type, nationality, national_id, passport_no,
                                degree_id, specialty, email, created_at)
  select 'باحث تجريبي ' || lpad(g::text,3,'0'),
         case when g % 4 = 0 then 'foreign' else 'egyptian' end,
         case when g % 4 = 0 then 'Testland-' || chr(65 + g % 3) end,
         case when g % 4 <> 0 then '2' || lpad(((g - 1) % 100)::text,2,'0') || '0101' || lpad(g::text,7,'0') end,
         case when g % 4 = 0 then 'TEST-P-' || lpad(g::text,4,'0') end,
         case when g % 10 in (0,1,2) then 1 when g % 10 in (3,4,5,6) then 2 when g % 10 = 7 then 3 else 4 end,
         (array['إدارة أعمال','محاسبة','اقتصاد','تمويل','موارد بشرية'])[1 + g % 5],
         'researcher' || lpad(g::text,3,'0') || '@example.test',
         timestamp '2018-01-01 09:00:00' + ((g * 29) % 3200) * interval '1 day'
           + make_interval(hours => g % 8)
  from generate_series(1, 400) g;

  for rs in select researcher_id, applicant_type, degree_id, created_at
              from crdc.researchers order by email loop
    for k in 1..3 loop
      v_opts := '{}';
      if rs.degree_id in (3,4) then
        exit when k > 1;
        v_type := 'thesis'; v_pages := 90 + (random()*90)::int;
        v_opts := array[case
          when rs.applicant_type = 'foreign' and random() < 0.2 then 'DT_RETAKE'
          when random() < 0.4 then 'DT_COURSE_EXAM'
          else 'DT_EXAM_ONLY' end];
      elsif k = 1 then
        v_type := 'thesis'; v_pages := 90 + (random()*90)::int;
        if random() < 0.85 then v_opts := v_opts || (case when random() < 0.7 then 'LANG_AR' else 'LANG_EN' end); end if;
        if random() < 0.80 then v_opts := v_opts || 'STAT_REVIEW'::text; end if;
        if random() < 0.55 then v_opts := v_opts || 'STAT_ANALYSIS'::text; end if;
        if random() < 0.90 then v_opts := v_opts || 'PLAG'::text; end if;
        if random() < 0.70 then v_opts := v_opts || (case when random() < 0.4 then 'DT_COURSE_EXAM' else 'DT_EXAM_ONLY' end); end if;
        if cardinality(v_opts) = 0 then v_opts := array['PLAG']; end if;
      elsif (k = 2 and random() < 0.70) or (k = 3 and rs.degree_id = 1 and random() < 0.40) then
        v_type := 'paper'; v_pages := 18 + (random()*14)::int;
        v_opts := array['PUB_ARBITRATION','PUB_PUBLISH'];
      else
        continue;
      end if;

      -- Scenario 3: redraw up to three times when the date falls outside a peak season.
      for v_try in 1..4 loop
        v_created := rs.created_at
          + make_interval(days => (random() * greatest(0, current_date - rs.created_at::date))::int,
                          hours => (random() * 8)::int);
        exit when extract(month from v_created) in (3, 4, 10, 11) or random() < 0.35;
      end loop;
      v_age := greatest(0, current_date - v_created::date);
      v_seq := v_seq + 1;
      insert into crdc.service_requests (researcher_id, work_type, work_title, page_count, created_at)
      values (rs.researcher_id, v_type,
              case when v_type = 'thesis' then 'رسالة تجريبية ' else 'بحث تجريبي ' end || lpad(v_seq::text,3,'0'),
              v_pages, v_created)
      returning request_id into v_req;

      v_items := '{}';
      foreach v_opt in array v_opts loop
        select fee_id into v_fee from crdc.fee_schedule
         where option_code = v_opt and applicant_type = rs.applicant_type;
        insert into crdc.request_items (request_id, fee_id, status_id, amount_due, created_at)
        values (v_req, v_fee, 1, crdc.calc_fee(v_fee, v_pages), v_created)
        returning item_id into v_item;
        v_items := v_items || v_item;
      end loop;

      v_paid := 2 + (random()*2)::int;
      if v_age >= v_paid then
        v_pseq := v_pseq + 1;
        insert into crdc.payments (request_id, payment_order_no, receipt_no, amount, currency, channel, paid_at)
        select v_req, 'PO-TEST-' || lpad(v_pseq::text,5,'0'), 'RC-TEST-' || lpad(v_pseq::text,5,'0'),
               sum(amount_due), max(currency),
               case when rs.applicant_type = 'egyptian' then 'treasury' else 'bank' end,
               (v_created + make_interval(days => v_paid))::date
        from crdc.request_items where request_id = v_req
        returning payment_id into v_pay;
        update crdc.request_items set payment_id = v_pay where request_id = v_req;
      end if;

      v_arb_c := null;   -- completion day of this request's arbitration item, if any
      foreach v_item in array v_items loop
        select f.option_code, f.service_id into v_optc, v_svc
          from crdc.request_items i join crdc.fee_schedule f using (fee_id) where i.item_id = v_item;
        v_pub := (v_svc = 1);
        s4 := v_paid + 1 + (random())::int;
        if v_optc = 'PUB_PUBLISH' and v_arb_c is not null then
          s4 := greatest(s4, v_arb_c + 1);   -- publishing follows arbitration when both are in one request
        end if;
        -- Scenario 2: one reviewer gets most non-statistical items.
        if v_svc = 3 then
          select staff_id into v_staff from crdc.staff_users where role = 'statistician' limit 1;
        else
          v_staff := case when random() < 0.75 then v_busy else v_other end;
        end if;
        v_ev_s := array[2,3,4]::smallint[];
        v_ev_d := array[1, v_paid, s4];
        if v_pub and random() < 0.35 then
          v_ev_s := v_ev_s || array[5,4]::smallint[];
          v_ev_d := v_ev_d || array[s4 + 6, s4 + 9];
          c := s4 + 9 + 5 + (random()*10)::int;
        elsif v_pub then
          c := s4 + 10 + (random()*20)::int;
        elsif v_optc = 'STAT_ANALYSIS' then
          c := s4 + 28 + (random()*20)::int;   -- Scenario 1: the slow service.
        else
          c := s4 + 3 + (random()*14)::int;
        end if;
        if v_staff = v_busy then
          c := c + (random()*8)::int;          -- Scenario 2: the overloaded reviewer is slower.
        end if;
        if v_optc = 'PUB_ARBITRATION' then v_arb_c := c; end if;
        v_ev_s := v_ev_s || array[6,7]::smallint[];
        v_ev_d := v_ev_d || array[c, c + 1 + (random()*2)::int];

        for v_i in 1..cardinality(v_ev_s) loop
          exit when v_ev_d[v_i] > v_age;
          insert into crdc.request_status_history (item_id, status_id, changed_at, changed_by)
          values (v_item, v_ev_s[v_i], v_created + make_interval(days => v_ev_d[v_i]),
                  case when v_ev_s[v_i] in (2,3) then v_cashier else v_staff end);
        end loop;

        select status_id into v_final from crdc.request_items where item_id = v_item;
        if v_final >= 4 then
          update crdc.request_items set assigned_staff_id = v_staff where item_id = v_item;
        end if;
        if v_final >= 4 and v_optc = 'PUB_PUBLISH' then
          v_journal := 1 + (random())::int;
          v_decision := case v_final
            when 4 then 'pending'
            when 5 then 'revisions'
            when 6 then case when random() < 0.2 then 'rejected' else 'accepted' end
            else case when random() < 0.2 then 'rejected' else 'accepted' end
          end;
          insert into crdc.publication_submissions (item_id, journal_id, issue_id, paper_language, decision, accepted_at)
          values (v_item, v_journal,
                  (select issue_id from crdc.journal_issues
                    where journal_id = v_journal and issue_year = extract(year from v_created)::int
                    order by random() limit 1),
                  case when random() < 0.75 then 'ar' else 'en' end,
                  v_decision,
                  case when v_decision = 'accepted' then
                    (select changed_at::date from crdc.request_status_history
                      where item_id = v_item and status_id = 6 order by changed_at desc limit 1) end);
        end if;
      end loop;
    end loop;
  end loop;
end $$;
commit;
