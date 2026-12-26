BEGIN;
CREATE TABLE public.kd_top (
    song text PRIMARY KEY CHECK (song IN ('twinkle','cloud','star','rain','storm','blaze','shadow')),
    scores jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(scores)='array' AND jsonb_array_length(scores)<=10)
);
ALTER TABLE public.kd_top ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.kd_top FROM PUBLIC, anon, authenticated;
INSERT INTO public.kd_top(song) VALUES ('twinkle'),('cloud'),('star'),('rain'),('storm'),('blaze'),('shadow');

CREATE FUNCTION public.kd_board(song_id text, alias_id text DEFAULT NULL, points integer DEFAULT NULL, accuracy integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $kd$
DECLARE current_scores jsonb; incoming jsonb; next_scores jsonb; previous jsonb;
BEGIN
    IF song_id IS NULL OR song_id NOT IN ('twinkle','cloud','star','rain','storm','blaze','shadow') THEN
        RAISE EXCEPTION 'invalid song' USING ERRCODE='22023';
    END IF;
    IF alias_id IS NULL AND points IS NULL AND accuracy IS NULL THEN
        SELECT scores INTO STRICT current_scores FROM public.kd_top WHERE song=song_id;
        RETURN jsonb_build_object('scores',current_scores);
    END IF;
    IF alias_id IS NULL OR alias_id !~ '^KD[a-f0-9]{8}$' OR length(alias_id)<>10
       OR points IS NULL OR points NOT BETWEEN 1 AND 10000000
       OR accuracy IS NULL OR accuracy NOT BETWEEN 0 AND 100 THEN
        RAISE EXCEPTION 'invalid score' USING ERRCODE='22023';
    END IF;
    SELECT scores INTO STRICT current_scores FROM public.kd_top WHERE song=song_id FOR UPDATE;
    incoming := jsonb_build_object('playerId',alias_id,'score',points,'rate',accuracy);
    SELECT item INTO previous FROM jsonb_array_elements(current_scores) item WHERE item->>'playerId'=alias_id;
    IF previous IS NOT NULL THEN
        RETURN jsonb_build_object('accepted',previous=incoming);
    END IF;
    SELECT jsonb_agg(item ORDER BY pos) INTO next_scores FROM (
        SELECT item,row_number() OVER (ORDER BY (item->>'score')::integer DESC,(item->>'rate')::integer DESC,n) AS pos
        FROM jsonb_array_elements(current_scores || jsonb_build_array(incoming)) WITH ORDINALITY AS x(item,n)
        ORDER BY pos LIMIT 10
    ) ranked;
    IF NOT next_scores @> jsonb_build_array(incoming) THEN
        RETURN jsonb_build_object('accepted',false);
    END IF;
    UPDATE public.kd_top SET scores=next_scores WHERE song=song_id;
    RETURN jsonb_build_object('accepted',true);
END;
$kd$;
REVOKE EXECUTE ON FUNCTION public.kd_board(text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kd_board(text,text,integer,integer) TO anon, authenticated, service_role;
COMMIT;
