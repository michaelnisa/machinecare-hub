-- Allow dedicated Fuel Requisition department staff (viewer role with department containing 'fuel')
-- to post confirmed fuel transactions to public.fuel_logs, update vehicle odometers, and update Trip Fuel Accounts.

CREATE OR REPLACE FUNCTION public.can_write(_org_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.has_role(auth.uid(), _org_id, 'owner')
      OR public.has_role(auth.uid(), _org_id, 'manager')
      OR public.has_role(auth.uid(), _org_id, 'engineer')
      OR public.has_role(auth.uid(), _org_id, 'technician')
      OR public.has_role(auth.uid(), _org_id, 'hr')
      OR public.has_role(auth.uid(), _org_id, 'accountant')
      OR (
        public.has_role(auth.uid(), _org_id, 'viewer')
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.organisation_id = _org_id
            AND lower(COALESCE(p.department, '')) ~ '(dispatch|fleet|operation|logistics|stores|inventory|procurement|safety|finance|account|fuel)'
        )
      );
$function$;
