-- Deployment-specific administrator, supplied by the local installation environment.
\getenv admin_username PLATFORM_ADMIN_USERNAME
\getenv admin_password PLATFORM_ADMIN_PASSWORD

INSERT INTO public.sys_dept (id, name, "orderNo", mpath)
VALUES (1, '默认部门', 0, '1.');

WITH credential AS (
  SELECT replace(gen_random_uuid()::text, '-', '') AS salt
)
INSERT INTO public.sys_user (id, username, password, psalt, status, dept_id, nickname)
SELECT 1, :'admin_username', md5(:'admin_password' || salt), salt, 1, 1, '平台管理员'
FROM credential;

INSERT INTO public.sys_user_roles (user_id, role_id) VALUES (1, 1);
SELECT setval(pg_get_serial_sequence('public.sys_dept', 'id'), 1);
SELECT setval(pg_get_serial_sequence('public.sys_user', 'id'), 1);
