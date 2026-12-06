-- Garante no próprio banco que um barbeiro não tenha dois atendimentos
-- ativos no mesmo período, mesmo que duas pessoas confirmem ao mesmo tempo.
--
-- 1. Restrição de exclusão em agendamentos: o PostgreSQL recusa qualquer
--    linha não cancelada cujo intervalo se sobreponha a outra do mesmo
--    barbeiro. Vale para qualquer caminho de inserção ou atualização.
-- 2. Trigger em bloqueios: usa o mesmo lock da linha do barbeiro que
--    criar_agendamento já usa, e confere os agendamentos depois de obtê-lo.
--    Assim um bloqueio e um agendamento simultâneos não passam juntos.
--
-- Nenhum dado é alterado. Se já existirem sobreposições, a migração para
-- com uma mensagem e nada é aplicado.

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

DO $$
DECLARE
  v_pares integer;
BEGIN
  SELECT count(*)
  INTO v_pares
  FROM public.agendamentos AS a
  JOIN public.agendamentos AS b
    ON a.id < b.id
   AND a.barbeiro_id = b.barbeiro_id
   AND a.data = b.data
   AND a.status <> 'cancelado'
   AND b.status <> 'cancelado'
   AND a.horario_inicio < b.horario_fim
   AND b.horario_inicio < a.horario_fim;

  IF v_pares > 0 THEN
    RAISE EXCEPTION
      'Existem % pares de agendamentos sobrepostos. Revise-os antes de aplicar esta migração.',
      v_pares;
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.agendamentos'::regclass
      AND conname = 'agendamentos_sem_sobreposicao'
  ) THEN
    -- '[)' inclui o início e exclui o fim: 09:00-09:30 e 09:30-10:00
    -- são horários vizinhos, não conflitantes.
    ALTER TABLE public.agendamentos
      ADD CONSTRAINT agendamentos_sem_sobreposicao
      EXCLUDE USING gist (
        barbeiro_id WITH =,
        tsrange(data + horario_inicio, data + horario_fim, '[)') WITH &&
      )
      WHERE (status <> 'cancelado');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.validar_bloqueio_sem_agendamentos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.ativo IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  -- Mesmo lock de criar_agendamento: para um mesmo barbeiro, bloqueios e
  -- agendamentos passam a ser gravados um de cada vez.
  PERFORM 1
  FROM public.barbeiros AS b
  WHERE b.id = NEW.barbeiro_id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.agendamentos AS a
    WHERE a.barbeiro_id = NEW.barbeiro_id
      AND a.data = NEW.data
      AND a.status <> 'cancelado'
      AND (
        NEW.dia_inteiro = true
        OR (
          a.horario_inicio < NEW.horario_fim
          AND a.horario_fim > NEW.horario_inicio
        )
      )
  ) THEN
    RAISE EXCEPTION
      'Existem agendamentos nesse período. Cancele ou reorganize os atendimentos primeiro.';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.validar_bloqueio_sem_agendamentos() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.validar_bloqueio_sem_agendamentos()
FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_validar_bloqueio_sem_agendamentos ON public.bloqueios;
CREATE TRIGGER trg_validar_bloqueio_sem_agendamentos
BEFORE INSERT ON public.bloqueios
FOR EACH ROW EXECUTE FUNCTION public.validar_bloqueio_sem_agendamentos();

COMMIT;
