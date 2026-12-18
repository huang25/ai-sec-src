-- Bootstrap data exported from the test platform with customer and runtime rows omitted.

INSERT INTO public.sys_role ("id", "name", "value", "status", "default")
SELECT "id", "name", "value", "status", "default" FROM jsonb_populate_recordset(NULL::public.sys_role, $seed$
[
  {
    "id": 1,
    "name": "超级管理员",
    "value": "admin",
    "status": 1,
    "default": false
  },
  {
    "id": 11,
    "name": "普通员工",
    "value": "Employee",
    "status": 1,
    "default": true
  }
]
$seed$);

INSERT INTO public.sys_menu ("id", "parent_id", "name", "path", "permission", "type", "icon", "order_no", "component", "is_ext", "ext_open_mode", "keep_alive", "show", "active_menu", "status")
SELECT "id", "parent_id", "name", "path", "permission", "type", "icon", "order_no", "component", "is_ext", "ext_open_mode", "keep_alive", "show", "active_menu", "status" FROM jsonb_populate_recordset(NULL::public.sys_menu, $seed$
[
  {
    "id": 1,
    "icon": "ant-design:setting-outlined",
    "name": "系统管理",
    "path": "/system",
    "show": 1,
    "type": 0,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": "",
    "parent_id": null,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 2,
    "icon": "ant-design:user-outlined",
    "name": "用户管理",
    "path": "/system/user",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "system/user/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:user:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 3,
    "icon": "ep:user",
    "name": "角色管理",
    "path": "/system/role",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": "system/role/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:role:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 4,
    "icon": "ep:menu",
    "name": "菜单管理",
    "path": "/system/menu",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": "system/menu/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:menu:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 5,
    "icon": "ep:monitor",
    "name": "系统监控",
    "path": "/system/monitor",
    "show": 1,
    "type": 0,
    "is_ext": false,
    "status": 1,
    "order_no": 5,
    "component": "",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 6,
    "icon": "",
    "name": "在线用户",
    "path": "/system/monitor/online",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "system/monitor/online/index",
    "parent_id": 5,
    "keep_alive": 0,
    "permission": "system:online:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 7,
    "icon": "",
    "name": "登录日志",
    "path": "/sys/monitor/login-log",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "system/monitor/log/login/index",
    "parent_id": 5,
    "keep_alive": 0,
    "permission": "system:log:login:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 8,
    "icon": "",
    "name": "服务监控",
    "path": "/system/monitor/serve",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": "system/monitor/serve/index",
    "parent_id": 5,
    "keep_alive": 0,
    "permission": "system:serve:stat",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 9,
    "icon": "ant-design:schedule-filled",
    "name": "任务调度",
    "path": "/system/schedule",
    "show": 1,
    "type": 0,
    "is_ext": false,
    "status": 1,
    "order_no": 6,
    "component": "",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 10,
    "icon": "",
    "name": "任务管理",
    "path": "/system/task",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "system/schedule/task/index",
    "parent_id": 9,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 11,
    "icon": "",
    "name": "任务日志",
    "path": "/system/task/log",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "system/schedule/log/index",
    "parent_id": 9,
    "keep_alive": 0,
    "permission": "system:task:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 20,
    "icon": "",
    "name": "新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 2,
    "keep_alive": 0,
    "permission": "system:user:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 21,
    "icon": "",
    "name": "删除",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 2,
    "keep_alive": 0,
    "permission": "system:user:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 22,
    "icon": "",
    "name": "更新",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 2,
    "keep_alive": 0,
    "permission": "system:user:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 23,
    "icon": "",
    "name": "查询",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 2,
    "keep_alive": 0,
    "permission": "system:user:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 24,
    "icon": "",
    "name": "新增",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 3,
    "keep_alive": 0,
    "permission": "system:role:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 25,
    "icon": "",
    "name": "删除",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 3,
    "keep_alive": 0,
    "permission": "system:role:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 26,
    "icon": "",
    "name": "修改",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 3,
    "keep_alive": 0,
    "permission": "system:role:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 27,
    "icon": "",
    "name": "查询",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 3,
    "keep_alive": 0,
    "permission": "system:role:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 28,
    "icon": null,
    "name": "新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 4,
    "keep_alive": 0,
    "permission": "system:menu:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 29,
    "icon": null,
    "name": "删除",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 4,
    "keep_alive": 0,
    "permission": "system:menu:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 30,
    "icon": "",
    "name": "修改",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 4,
    "keep_alive": 0,
    "permission": "system:menu:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 31,
    "icon": null,
    "name": "查询",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 4,
    "keep_alive": 0,
    "permission": "system:menu:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 32,
    "icon": "",
    "name": "下线",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 6,
    "keep_alive": 0,
    "permission": "system:online:kick",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 34,
    "icon": "",
    "name": "新增",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 35,
    "icon": "",
    "name": "删除",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 36,
    "icon": "",
    "name": "执行一次",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:once",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 37,
    "icon": "",
    "name": "查询",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 38,
    "icon": "",
    "name": "运行",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:start",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 39,
    "icon": "",
    "name": "暂停",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:stop",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 40,
    "icon": "",
    "name": "更新",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 10,
    "keep_alive": 0,
    "permission": "system:task:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 41,
    "icon": "",
    "name": "查询登录日志",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 7,
    "keep_alive": 0,
    "permission": "system:log:login:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 42,
    "icon": "",
    "name": "查询任务日志",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 7,
    "keep_alive": 0,
    "permission": "system:log:task:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 43,
    "icon": "ant-design:info-circle-outlined",
    "name": "关于",
    "path": "/about",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 260,
    "component": "account/about",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 54,
    "icon": "",
    "name": "修改密码",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 5,
    "component": null,
    "parent_id": 2,
    "keep_alive": 0,
    "permission": "system:user:password",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 56,
    "icon": "ant-design:book-outlined",
    "name": "字典管理",
    "path": "/system/dict-type",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": "system/dict-type/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:dict-type:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 57,
    "icon": "",
    "name": "新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 56,
    "keep_alive": 0,
    "permission": "system:dict-type:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 58,
    "icon": "",
    "name": "修改",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 56,
    "keep_alive": 0,
    "permission": "system:dict-type:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 59,
    "icon": "",
    "name": "删除",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 56,
    "keep_alive": 0,
    "permission": "system:dict-type:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 60,
    "icon": "",
    "name": "查询",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": null,
    "parent_id": 56,
    "keep_alive": 0,
    "permission": "system:dict-type:info",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 61,
    "icon": "ant-design:deployment-unit-outlined",
    "name": "部门管理",
    "path": "/system/dept",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": "system/dept/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:dept:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 62,
    "icon": "",
    "name": "新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 61,
    "keep_alive": 0,
    "permission": "system:dept:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 63,
    "icon": "",
    "name": "修改",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 61,
    "keep_alive": 0,
    "permission": "system:dept:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 64,
    "icon": "",
    "name": "删除",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 61,
    "keep_alive": 0,
    "permission": "system:dept:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 65,
    "icon": "",
    "name": "查询",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": null,
    "parent_id": 61,
    "keep_alive": 0,
    "permission": "system:dept:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 68,
    "icon": "",
    "name": "健康检查",
    "path": "/health",
    "show": 0,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": "",
    "parent_id": 5,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 69,
    "icon": "",
    "name": "网络",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 68,
    "keep_alive": 0,
    "permission": "app:health:network",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 70,
    "icon": "",
    "name": "数据库",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 68,
    "keep_alive": 0,
    "permission": "app:health: database",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 86,
    "icon": "ep:edit",
    "name": "参数配置",
    "path": "/param-config",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": "system/param-config/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:param-config:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 87,
    "icon": "",
    "name": "查询",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 86,
    "keep_alive": 0,
    "permission": "system:param-config:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 88,
    "icon": "",
    "name": "新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 86,
    "keep_alive": 0,
    "permission": "system:param-config:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 89,
    "icon": "",
    "name": "更新",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 86,
    "keep_alive": 0,
    "permission": "system:param-config:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 92,
    "icon": "",
    "name": "删除",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 86,
    "keep_alive": 0,
    "permission": "system:param-config:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 107,
    "icon": "ant-design:facebook-outlined",
    "name": "字典项管理",
    "path": "system/dict-item/:id",
    "show": 0,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": "system/dict-item/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:dict-item:list",
    "active_menu": "字典管理",
    "ext_open_mode": 1
  },
  {
    "id": 108,
    "icon": "",
    "name": "新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 107,
    "keep_alive": 0,
    "permission": "system:dict-item:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 109,
    "icon": "",
    "name": "更新",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 107,
    "keep_alive": 0,
    "permission": "system:dict-item:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 110,
    "icon": "",
    "name": "删除",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 107,
    "keep_alive": 0,
    "permission": "system:dict-item:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 111,
    "icon": "",
    "name": "查询",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 107,
    "keep_alive": 0,
    "permission": "system:dict-item:info",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 115,
    "icon": "ant-design:cloud-server-outlined",
    "name": "文件中心",
    "path": "netdisk",
    "show": 1,
    "type": 0,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": null,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 116,
    "icon": "",
    "name": "团队文件",
    "path": "/netdisk/manage",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": "netdisk/manage",
    "parent_id": 115,
    "keep_alive": 0,
    "permission": "netdisk:manage:list,netdisk:manage:read,netdisk:manage:mark",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 121,
    "icon": "",
    "name": "上传文件",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 116,
    "keep_alive": 0,
    "permission": "netdisk:manage:token",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 123,
    "icon": "",
    "name": "下载文件",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 116,
    "keep_alive": 0,
    "permission": "netdisk:manage:download",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 125,
    "icon": "",
    "name": "复制文件",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 116,
    "keep_alive": 0,
    "permission": "netdisk:manage:copy",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 127,
    "icon": "",
    "name": "团队概览",
    "path": "/netdisk/overview",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": "netdisk/overview",
    "parent_id": 115,
    "keep_alive": 0,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 138,
    "icon": "CloudServerOutlined",
    "name": "模型网关",
    "path": "/gateway",
    "show": 1,
    "type": 0,
    "is_ext": false,
    "status": 1,
    "order_no": 250,
    "component": null,
    "parent_id": null,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 139,
    "icon": "ApiOutlined",
    "name": "模型服务",
    "path": "/gateway/channel",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": "gateway/channel/index",
    "parent_id": 138,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 140,
    "icon": "KeyOutlined",
    "name": "API Key 管理",
    "path": "/gateway/key",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": "gateway/key/index",
    "parent_id": 138,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 141,
    "icon": "HistoryOutlined",
    "name": "调用日志",
    "path": "/gateway/conversation-log",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": "gateway/conversation-log/index",
    "parent_id": 138,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 143,
    "icon": "SafetyCertificateOutlined",
    "name": "审计日志",
    "path": "/gateway/audit",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 5,
    "component": "gateway/audit/index",
    "parent_id": 138,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 145,
    "icon": "TeamOutlined",
    "name": "员工模型与额度",
    "path": "/gateway/account",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": "gateway/account/index",
    "parent_id": 138,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 146,
    "icon": "",
    "name": "修改计价",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 6,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:model:edit",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 147,
    "icon": "",
    "name": "密钥管控",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 140,
    "keep_alive": 1,
    "permission": "key:manage",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 148,
    "icon": "",
    "name": "调用日志列表",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 141,
    "keep_alive": 1,
    "permission": "gw:conv:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 149,
    "icon": "",
    "name": "渠道列表",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:channel:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 150,
    "icon": "",
    "name": "额度调整记录",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 145,
    "keep_alive": 1,
    "permission": "gw:quota:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 151,
    "icon": "",
    "name": "编辑渠道",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:channel:edit",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 152,
    "icon": "",
    "name": "员工账户列表",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 145,
    "keep_alive": 1,
    "permission": "gw:account:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 153,
    "icon": "",
    "name": "组织日志与会话轨迹",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 141,
    "keep_alive": 1,
    "permission": "gw:conv:manage",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 154,
    "icon": "",
    "name": "查看网关审计日志",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 143,
    "keep_alive": 1,
    "permission": "gw:audit:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 155,
    "icon": "",
    "name": "管理模型授权",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 5,
    "component": null,
    "parent_id": 145,
    "keep_alive": 1,
    "permission": "grant:manage",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 156,
    "icon": "",
    "name": "删除渠道",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:channel:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 157,
    "icon": "",
    "name": "渠道启停",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:channel:toggle",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 158,
    "icon": "",
    "name": "新增渠道",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:channel:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 159,
    "icon": "",
    "name": "额度调整",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 145,
    "keep_alive": 1,
    "permission": "gw:quota:adjust",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 160,
    "icon": "",
    "name": "查询模型授权",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": null,
    "parent_id": 145,
    "keep_alive": 1,
    "permission": "grant:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 161,
    "icon": "",
    "name": "模型列表",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 5,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:model:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 162,
    "icon": "",
    "name": "操作日志",
    "path": "/system/monitor/operation-log",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": "system/monitor/log/operation/index",
    "parent_id": 5,
    "keep_alive": 1,
    "permission": "system:log:operation:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 163,
    "icon": "",
    "name": "查询操作日志",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 162,
    "keep_alive": 1,
    "permission": "system:log:operation:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 164,
    "icon": "",
    "name": "导出操作日志",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 162,
    "keep_alive": 1,
    "permission": "system:log:operation:export",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 165,
    "icon": "",
    "name": "文件审核",
    "path": "/netdisk/review",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": "netdisk/review",
    "parent_id": 115,
    "keep_alive": 1,
    "permission": "",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 168,
    "icon": "ant-design:database-outlined",
    "name": "业务基础数据",
    "path": "/system/business-reference-data",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 7,
    "component": "system/business-reference-data/index",
    "parent_id": 1,
    "keep_alive": 1,
    "permission": "system:business-reference-data:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 171,
    "icon": "",
    "name": "配置文件权限",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": null,
    "parent_id": 116,
    "keep_alive": 1,
    "permission": "netdisk:permission:list,netdisk:permission:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 174,
    "icon": "",
    "name": "我的 API Key",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 140,
    "keep_alive": 1,
    "permission": "key:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 176,
    "icon": "",
    "name": "创建 API Key",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 140,
    "keep_alive": 1,
    "permission": "key:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 177,
    "icon": "",
    "name": "查看我的模型",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 7,
    "component": null,
    "parent_id": 139,
    "keep_alive": 1,
    "permission": "gw:model:mine",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 182,
    "icon": "",
    "name": "导入基础数据表",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 168,
    "keep_alive": 1,
    "permission": "system:business-reference-data:import",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 183,
    "icon": "",
    "name": "编辑基础数据表",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 168,
    "keep_alive": 1,
    "permission": "system:business-reference-data:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 184,
    "icon": "",
    "name": "删除基础数据表",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 168,
    "keep_alive": 1,
    "permission": "system:business-reference-data:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 185,
    "icon": "",
    "name": "导出基础数据表",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": null,
    "parent_id": 168,
    "keep_alive": 1,
    "permission": "system:business-reference-data:export",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 187,
    "icon": "",
    "name": "查看业务基础数据",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 168,
    "keep_alive": 1,
    "permission": "system:business-reference-data:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 209,
    "icon": "",
    "name": "管理团队文件",
    "path": null,
    "show": 0,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": -1,
    "component": null,
    "parent_id": 116,
    "keep_alive": 1,
    "permission": "netdisk:manage:all",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 213,
    "icon": "",
    "name": "新建文件夹",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 116,
    "keep_alive": 1,
    "permission": "netdisk:manage:mkdir",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 237,
    "icon": "",
    "name": "管理文件审核",
    "path": null,
    "show": 0,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 165,
    "keep_alive": 1,
    "permission": "netdisk:review:manage",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 238,
    "icon": "",
    "name": "查看文件审核",
    "path": null,
    "show": 0,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": null,
    "parent_id": 165,
    "keep_alive": 1,
    "permission": "netdisk:review:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 245,
    "icon": "ant-design:database-outlined",
    "name": "数据源管理",
    "path": "/system/data-source",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 8,
    "component": "system/data-source/index",
    "parent_id": 1,
    "keep_alive": 1,
    "permission": "system:data-source:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 246,
    "icon": "",
    "name": "新增数据源",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:data-source:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 247,
    "icon": "",
    "name": "查看数据源",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:data-source:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 248,
    "icon": "",
    "name": "编辑数据源",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:data-source:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 249,
    "icon": "",
    "name": "删除数据源",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 4,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:data-source:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 250,
    "icon": "",
    "name": "连接测试",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 5,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:data-source:test",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 251,
    "icon": "",
    "name": "能力列表",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 6,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:capability:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 253,
    "icon": "",
    "name": "能力新增",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 8,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:capability:create",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 254,
    "icon": "",
    "name": "能力编辑",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 9,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:capability:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 255,
    "icon": "",
    "name": "能力删除",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 10,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:capability:delete",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 256,
    "icon": "",
    "name": "能力授权",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 11,
    "component": "",
    "parent_id": 245,
    "keep_alive": 1,
    "permission": "system:capability:grant",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 258,
    "icon": "ant-design:api-outlined",
    "name": "能力接入管理",
    "path": "/system/mcp-gateway",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 9,
    "component": "system/mcp-gateway/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": null,
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 259,
    "icon": "ep:folder-opened",
    "name": "文件配置",
    "path": "/file-config",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 256,
    "component": "system/file-config/index",
    "parent_id": 1,
    "keep_alive": 0,
    "permission": "system:file-config:list",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 260,
    "icon": "",
    "name": "查询",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 259,
    "keep_alive": 0,
    "permission": "system:file-config:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 261,
    "icon": "",
    "name": "更新",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 255,
    "component": null,
    "parent_id": 259,
    "keep_alive": 0,
    "permission": "system:file-config:update",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 262,
    "icon": "",
    "name": "查看授权",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": null,
    "parent_id": 258,
    "keep_alive": 1,
    "permission": "mcp-gateway:view",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 263,
    "icon": "",
    "name": "维护授权",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 2,
    "component": null,
    "parent_id": 258,
    "keep_alive": 1,
    "permission": "mcp-gateway:manage",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 264,
    "icon": "",
    "name": "查看调用记录",
    "path": null,
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 3,
    "component": null,
    "parent_id": 258,
    "keep_alive": 1,
    "permission": "mcp-gateway:logs",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 265,
    "icon": "ant-design:setting-outlined",
    "name": "企业品牌配置",
    "path": "/system/enterprise-config",
    "show": 1,
    "type": 1,
    "is_ext": false,
    "status": 1,
    "order_no": 9,
    "component": "system/enterprise-config/index",
    "parent_id": 1,
    "keep_alive": 1,
    "permission": "system:enterprise-config:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 266,
    "icon": "",
    "name": "读取企业配置",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 0,
    "component": "",
    "parent_id": 265,
    "keep_alive": 1,
    "permission": "system:enterprise-config:read",
    "active_menu": null,
    "ext_open_mode": 1
  },
  {
    "id": 267,
    "icon": "",
    "name": "更新企业品牌配置",
    "path": "",
    "show": 1,
    "type": 2,
    "is_ext": false,
    "status": 1,
    "order_no": 1,
    "component": "",
    "parent_id": 265,
    "keep_alive": 1,
    "permission": "system:enterprise-config:update",
    "active_menu": null,
    "ext_open_mode": 1
  }
]
$seed$);

INSERT INTO public.sys_role_menus ("role_id", "menu_id")
SELECT "role_id", "menu_id" FROM jsonb_populate_recordset(NULL::public.sys_role_menus, $seed$
[
  {
    "role_id": 1,
    "menu_id": 1
  },
  {
    "role_id": 1,
    "menu_id": 2
  },
  {
    "role_id": 1,
    "menu_id": 3
  },
  {
    "role_id": 1,
    "menu_id": 4
  },
  {
    "role_id": 1,
    "menu_id": 5
  },
  {
    "role_id": 1,
    "menu_id": 6
  },
  {
    "role_id": 1,
    "menu_id": 7
  },
  {
    "role_id": 1,
    "menu_id": 8
  },
  {
    "role_id": 1,
    "menu_id": 9
  },
  {
    "role_id": 1,
    "menu_id": 10
  },
  {
    "role_id": 1,
    "menu_id": 11
  },
  {
    "role_id": 1,
    "menu_id": 20
  },
  {
    "role_id": 1,
    "menu_id": 21
  },
  {
    "role_id": 1,
    "menu_id": 22
  },
  {
    "role_id": 1,
    "menu_id": 23
  },
  {
    "role_id": 1,
    "menu_id": 24
  },
  {
    "role_id": 1,
    "menu_id": 25
  },
  {
    "role_id": 1,
    "menu_id": 26
  },
  {
    "role_id": 1,
    "menu_id": 27
  },
  {
    "role_id": 1,
    "menu_id": 28
  },
  {
    "role_id": 1,
    "menu_id": 29
  },
  {
    "role_id": 1,
    "menu_id": 30
  },
  {
    "role_id": 1,
    "menu_id": 31
  },
  {
    "role_id": 1,
    "menu_id": 32
  },
  {
    "role_id": 1,
    "menu_id": 34
  },
  {
    "role_id": 1,
    "menu_id": 35
  },
  {
    "role_id": 1,
    "menu_id": 36
  },
  {
    "role_id": 1,
    "menu_id": 37
  },
  {
    "role_id": 1,
    "menu_id": 38
  },
  {
    "role_id": 1,
    "menu_id": 39
  },
  {
    "role_id": 1,
    "menu_id": 40
  },
  {
    "role_id": 1,
    "menu_id": 41
  },
  {
    "role_id": 1,
    "menu_id": 42
  },
  {
    "role_id": 1,
    "menu_id": 43
  },
  {
    "role_id": 1,
    "menu_id": 54
  },
  {
    "role_id": 1,
    "menu_id": 56
  },
  {
    "role_id": 1,
    "menu_id": 57
  },
  {
    "role_id": 1,
    "menu_id": 58
  },
  {
    "role_id": 1,
    "menu_id": 59
  },
  {
    "role_id": 1,
    "menu_id": 60
  },
  {
    "role_id": 1,
    "menu_id": 61
  },
  {
    "role_id": 1,
    "menu_id": 62
  },
  {
    "role_id": 1,
    "menu_id": 63
  },
  {
    "role_id": 1,
    "menu_id": 64
  },
  {
    "role_id": 1,
    "menu_id": 65
  },
  {
    "role_id": 1,
    "menu_id": 68
  },
  {
    "role_id": 1,
    "menu_id": 69
  },
  {
    "role_id": 1,
    "menu_id": 70
  },
  {
    "role_id": 1,
    "menu_id": 86
  },
  {
    "role_id": 1,
    "menu_id": 87
  },
  {
    "role_id": 1,
    "menu_id": 88
  },
  {
    "role_id": 1,
    "menu_id": 89
  },
  {
    "role_id": 1,
    "menu_id": 92
  },
  {
    "role_id": 1,
    "menu_id": 107
  },
  {
    "role_id": 1,
    "menu_id": 108
  },
  {
    "role_id": 1,
    "menu_id": 109
  },
  {
    "role_id": 1,
    "menu_id": 110
  },
  {
    "role_id": 1,
    "menu_id": 111
  },
  {
    "role_id": 1,
    "menu_id": 115
  },
  {
    "role_id": 1,
    "menu_id": 116
  },
  {
    "role_id": 1,
    "menu_id": 121
  },
  {
    "role_id": 1,
    "menu_id": 123
  },
  {
    "role_id": 1,
    "menu_id": 125
  },
  {
    "role_id": 1,
    "menu_id": 127
  },
  {
    "role_id": 1,
    "menu_id": 138
  },
  {
    "role_id": 1,
    "menu_id": 139
  },
  {
    "role_id": 1,
    "menu_id": 140
  },
  {
    "role_id": 1,
    "menu_id": 141
  },
  {
    "role_id": 1,
    "menu_id": 143
  },
  {
    "role_id": 1,
    "menu_id": 145
  },
  {
    "role_id": 1,
    "menu_id": 146
  },
  {
    "role_id": 1,
    "menu_id": 147
  },
  {
    "role_id": 1,
    "menu_id": 148
  },
  {
    "role_id": 1,
    "menu_id": 149
  },
  {
    "role_id": 1,
    "menu_id": 150
  },
  {
    "role_id": 1,
    "menu_id": 151
  },
  {
    "role_id": 1,
    "menu_id": 152
  },
  {
    "role_id": 1,
    "menu_id": 153
  },
  {
    "role_id": 1,
    "menu_id": 154
  },
  {
    "role_id": 1,
    "menu_id": 155
  },
  {
    "role_id": 1,
    "menu_id": 156
  },
  {
    "role_id": 1,
    "menu_id": 157
  },
  {
    "role_id": 1,
    "menu_id": 158
  },
  {
    "role_id": 1,
    "menu_id": 159
  },
  {
    "role_id": 1,
    "menu_id": 160
  },
  {
    "role_id": 1,
    "menu_id": 161
  },
  {
    "role_id": 1,
    "menu_id": 162
  },
  {
    "role_id": 1,
    "menu_id": 163
  },
  {
    "role_id": 1,
    "menu_id": 164
  },
  {
    "role_id": 1,
    "menu_id": 165
  },
  {
    "role_id": 1,
    "menu_id": 168
  },
  {
    "role_id": 1,
    "menu_id": 171
  },
  {
    "role_id": 1,
    "menu_id": 174
  },
  {
    "role_id": 1,
    "menu_id": 176
  },
  {
    "role_id": 1,
    "menu_id": 177
  },
  {
    "role_id": 1,
    "menu_id": 182
  },
  {
    "role_id": 1,
    "menu_id": 183
  },
  {
    "role_id": 1,
    "menu_id": 184
  },
  {
    "role_id": 1,
    "menu_id": 185
  },
  {
    "role_id": 1,
    "menu_id": 187
  },
  {
    "role_id": 1,
    "menu_id": 209
  },
  {
    "role_id": 1,
    "menu_id": 213
  },
  {
    "role_id": 1,
    "menu_id": 237
  },
  {
    "role_id": 1,
    "menu_id": 238
  },
  {
    "role_id": 1,
    "menu_id": 245
  },
  {
    "role_id": 1,
    "menu_id": 246
  },
  {
    "role_id": 1,
    "menu_id": 247
  },
  {
    "role_id": 1,
    "menu_id": 248
  },
  {
    "role_id": 1,
    "menu_id": 249
  },
  {
    "role_id": 1,
    "menu_id": 250
  },
  {
    "role_id": 1,
    "menu_id": 251
  },
  {
    "role_id": 1,
    "menu_id": 253
  },
  {
    "role_id": 1,
    "menu_id": 254
  },
  {
    "role_id": 1,
    "menu_id": 255
  },
  {
    "role_id": 1,
    "menu_id": 256
  },
  {
    "role_id": 1,
    "menu_id": 258
  },
  {
    "role_id": 1,
    "menu_id": 259
  },
  {
    "role_id": 1,
    "menu_id": 260
  },
  {
    "role_id": 1,
    "menu_id": 261
  },
  {
    "role_id": 1,
    "menu_id": 262
  },
  {
    "role_id": 1,
    "menu_id": 263
  },
  {
    "role_id": 1,
    "menu_id": 264
  },
  {
    "role_id": 1,
    "menu_id": 265
  },
  {
    "role_id": 1,
    "menu_id": 266
  },
  {
    "role_id": 1,
    "menu_id": 267
  },
  {
    "menu_id": 1,
    "role_id": 11
  },
  {
    "menu_id": 56,
    "role_id": 11
  },
  {
    "menu_id": 60,
    "role_id": 11
  },
  {
    "menu_id": 107,
    "role_id": 11
  },
  {
    "menu_id": 111,
    "role_id": 11
  },
  {
    "menu_id": 115,
    "role_id": 11
  },
  {
    "menu_id": 116,
    "role_id": 11
  },
  {
    "menu_id": 121,
    "role_id": 11
  },
  {
    "menu_id": 123,
    "role_id": 11
  },
  {
    "menu_id": 138,
    "role_id": 11
  },
  {
    "menu_id": 139,
    "role_id": 11
  },
  {
    "menu_id": 140,
    "role_id": 11
  },
  {
    "menu_id": 165,
    "role_id": 11
  },
  {
    "menu_id": 174,
    "role_id": 11
  },
  {
    "menu_id": 176,
    "role_id": 11
  },
  {
    "menu_id": 177,
    "role_id": 11
  },
  {
    "menu_id": 209,
    "role_id": 11
  },
  {
    "menu_id": 213,
    "role_id": 11
  },
  {
    "menu_id": 237,
    "role_id": 11
  },
  {
    "menu_id": 238,
    "role_id": 11
  },
  {
    "menu_id": 245,
    "role_id": 11
  },
  {
    "menu_id": 246,
    "role_id": 11
  },
  {
    "menu_id": 247,
    "role_id": 11
  },
  {
    "menu_id": 248,
    "role_id": 11
  },
  {
    "menu_id": 249,
    "role_id": 11
  },
  {
    "menu_id": 250,
    "role_id": 11
  },
  {
    "menu_id": 251,
    "role_id": 11
  },
  {
    "menu_id": 253,
    "role_id": 11
  },
  {
    "menu_id": 254,
    "role_id": 11
  },
  {
    "menu_id": 255,
    "role_id": 11
  },
  {
    "menu_id": 256,
    "role_id": 11
  }
]
$seed$);

INSERT INTO public.sys_dict_type ("id", "name", "code", "status")
SELECT "id", "name", "code", "status" FROM jsonb_populate_recordset(NULL::public.sys_dict_type, $seed$
[
  {
    "id": 1,
    "code": "sys_user_gender",
    "name": "性别",
    "status": 1
  },
  {
    "id": 2,
    "code": "sys_show_hide",
    "name": "菜单显示状态",
    "status": 1
  },
  {
    "id": 3,
    "code": "a77",
    "name": "2",
    "status": 1
  },
  {
    "id": 4,
    "code": "datasource_type",
    "name": "数据源类型",
    "status": 1
  },
  {
    "id": 5,
    "code": "datasource_rw_mode",
    "name": "数据源读写类型",
    "status": 1
  },
  {
    "id": 6,
    "code": "dosage",
    "name": "药房-剂型",
    "status": 1
  },
  {
    "id": 7,
    "code": "drugCategory",
    "name": "药房-药品分类",
    "status": 1
  },
  {
    "id": 8,
    "code": "specialCategories",
    "name": "药房-特殊管理药品",
    "status": 1
  },
  {
    "id": 9,
    "code": "storage",
    "name": "药房-贮藏",
    "status": 1
  },
  {
    "id": 10,
    "code": "drugExportFields",
    "name": "药房-导出字段",
    "status": 1
  },
  {
    "id": 11,
    "code": "reviewNode",
    "name": "药房-药品核对节点",
    "status": 1
  },
  {
    "id": 12,
    "code": "rxCategory",
    "name": "药房-按是否处方药分类",
    "status": 1
  },
  {
    "id": 13,
    "code": "medicineCategory",
    "name": "药房-按中西成药分类",
    "status": 1
  },
  {
    "id": 14,
    "code": "insuranceClassCategory",
    "name": "药房-按医保甲乙分类",
    "status": 1
  },
  {
    "id": 15,
    "code": "returnableCategory",
    "name": "药房-按是否退货分类",
    "status": 1
  }
]
$seed$);

INSERT INTO public.sys_dict_item ("id", "label", "value", "orderNo", "status", "type_id")
SELECT "id", "label", "value", "orderNo", "status", "type_id" FROM jsonb_populate_recordset(NULL::public.sys_dict_item, $seed$
[
  {
    "id": 1,
    "label": "男",
    "value": "1",
    "status": 1,
    "orderNo": 3,
    "type_id": 1
  },
  {
    "id": 2,
    "label": "女",
    "value": "0",
    "status": 1,
    "orderNo": 2,
    "type_id": 1
  },
  {
    "id": 3,
    "label": "人妖王",
    "value": "3",
    "status": 1,
    "orderNo": 0,
    "type_id": 1
  },
  {
    "id": 5,
    "label": "显示",
    "value": "1",
    "status": 1,
    "orderNo": 0,
    "type_id": 2
  },
  {
    "id": 6,
    "label": "隐藏",
    "value": "0",
    "status": 1,
    "orderNo": 0,
    "type_id": 2
  },
  {
    "id": 7,
    "label": "MySQL",
    "value": "mysql",
    "status": 1,
    "orderNo": 1,
    "type_id": 4
  },
  {
    "id": 8,
    "label": "PostgreSQL",
    "value": "postgres",
    "status": 1,
    "orderNo": 2,
    "type_id": 4
  },
  {
    "id": 9,
    "label": "只读",
    "value": "readonly",
    "status": 1,
    "orderNo": 1,
    "type_id": 5
  },
  {
    "id": 10,
    "label": "读写",
    "value": "readwrite",
    "status": 1,
    "orderNo": 2,
    "type_id": 5
  },
  {
    "id": 11,
    "label": "Oracle",
    "value": "oracle",
    "status": 1,
    "orderNo": 3,
    "type_id": 4
  },
  {
    "id": 12,
    "label": "达梦",
    "value": "dm",
    "status": 1,
    "orderNo": 4,
    "type_id": 4
  },
  {
    "id": 13,
    "label": "胶囊剂",
    "value": "0302",
    "status": 1,
    "orderNo": 0,
    "type_id": 6
  },
  {
    "id": 14,
    "label": "颗粒剂",
    "value": "0304",
    "status": 1,
    "orderNo": 0,
    "type_id": 6
  },
  {
    "id": 15,
    "label": "片剂",
    "value": "0301",
    "status": 1,
    "orderNo": 0,
    "type_id": 6
  },
  {
    "id": 16,
    "label": "缓释胶囊",
    "value": "0307",
    "status": 1,
    "orderNo": 0,
    "type_id": 6
  },
  {
    "id": 17,
    "label": "注射剂",
    "value": "0305",
    "status": 1,
    "orderNo": 0,
    "type_id": 6
  },
  {
    "id": 18,
    "label": "化学药品",
    "value": "A",
    "status": 1,
    "orderNo": 0,
    "type_id": 7
  },
  {
    "id": 19,
    "label": "中成药",
    "value": "B",
    "status": 1,
    "orderNo": 0,
    "type_id": 7
  },
  {
    "id": 20,
    "label": "生物制品",
    "value": "B",
    "status": 1,
    "orderNo": 0,
    "type_id": 7
  },
  {
    "id": 21,
    "label": "医疗器械",
    "value": "D",
    "status": 1,
    "orderNo": 0,
    "type_id": 7
  },
  {
    "id": 22,
    "label": "麻醉药品",
    "value": "麻醉药品",
    "status": 1,
    "orderNo": 0,
    "type_id": 8
  },
  {
    "id": 23,
    "label": "精神药品",
    "value": "精神药品",
    "status": 1,
    "orderNo": 0,
    "type_id": 8
  },
  {
    "id": 24,
    "label": "医疗用毒性药品",
    "value": "医疗用毒性药品",
    "status": 1,
    "orderNo": 0,
    "type_id": 8
  },
  {
    "id": 25,
    "label": "放射性药品",
    "value": "放射性药品",
    "status": 1,
    "orderNo": 0,
    "type_id": 8
  },
  {
    "id": 26,
    "label": "cool-dry",
    "value": "密封，在阴凉干燥处保存（不超过20℃）",
    "status": 1,
    "orderNo": 0,
    "type_id": 9
  },
  {
    "id": 27,
    "label": "room",
    "value": "密封，常温保存",
    "status": 1,
    "orderNo": 0,
    "type_id": 9
  },
  {
    "id": 28,
    "label": "dark",
    "value": "遮光，密封保存",
    "status": 1,
    "orderNo": 0,
    "type_id": 9
  },
  {
    "id": 29,
    "label": "cold",
    "value": "冷藏（2-8℃）",
    "status": 1,
    "orderNo": 0,
    "type_id": 9
  },
  {
    "id": 63,
    "label": "商品部录入",
    "value": "goods",
    "status": 1,
    "orderNo": 1,
    "type_id": 11
  },
  {
    "id": 64,
    "label": "质检部复核",
    "value": "quality",
    "status": 1,
    "orderNo": 2,
    "type_id": 11
  },
  {
    "id": 65,
    "label": "IT部确认",
    "value": "it",
    "status": 1,
    "orderNo": 3,
    "type_id": 11
  },
  {
    "id": 66,
    "label": "数据库入库",
    "value": "stored",
    "status": 1,
    "orderNo": 4,
    "type_id": 11
  },
  {
    "id": 67,
    "label": "单号",
    "value": "billNo",
    "status": 1,
    "orderNo": 1,
    "type_id": 10
  },
  {
    "id": 68,
    "label": "商品编码",
    "value": "productCode",
    "status": 1,
    "orderNo": 2,
    "type_id": 10
  },
  {
    "id": 69,
    "label": "商品状态",
    "value": "productStatus",
    "status": 1,
    "orderNo": 3,
    "type_id": 10
  },
  {
    "id": 70,
    "label": "经营方式",
    "value": "businessType",
    "status": 1,
    "orderNo": 4,
    "type_id": 10
  },
  {
    "id": 71,
    "label": "品名",
    "value": "genericName",
    "status": 1,
    "orderNo": 5,
    "type_id": 10
  },
  {
    "id": 72,
    "label": "规格",
    "value": "spec",
    "status": 1,
    "orderNo": 6,
    "type_id": 10
  },
  {
    "id": 73,
    "label": "中包装数",
    "value": "midPackQty",
    "status": 1,
    "orderNo": 7,
    "type_id": 10
  },
  {
    "id": 74,
    "label": "生产企业",
    "value": "manufacturer",
    "status": 1,
    "orderNo": 8,
    "type_id": 10
  },
  {
    "id": 75,
    "label": "单位",
    "value": "unit",
    "status": 1,
    "orderNo": 9,
    "type_id": 10
  },
  {
    "id": 76,
    "label": "件数",
    "value": "pieceQty",
    "status": 1,
    "orderNo": 10,
    "type_id": 10
  },
  {
    "id": 77,
    "label": "个性标识",
    "value": "personalizedFlag",
    "status": 1,
    "orderNo": 11,
    "type_id": 10
  },
  {
    "id": 78,
    "label": "进价",
    "value": "purchasePrice",
    "status": 1,
    "orderNo": 12,
    "type_id": 10
  },
  {
    "id": 79,
    "label": "零售价",
    "value": "retailPrice",
    "status": 1,
    "orderNo": 13,
    "type_id": 10
  },
  {
    "id": 80,
    "label": "条形码",
    "value": "barcode",
    "status": 1,
    "orderNo": 14,
    "type_id": 10
  },
  {
    "id": 81,
    "label": "批准文号",
    "value": "approvalNo",
    "status": 1,
    "orderNo": 15,
    "type_id": 10
  },
  {
    "id": 82,
    "label": "贮存条件",
    "value": "storageClass",
    "status": 1,
    "orderNo": 16,
    "type_id": 10
  },
  {
    "id": 83,
    "label": "失效日数",
    "value": "shelfLifeDays",
    "status": 1,
    "orderNo": 17,
    "type_id": 10
  },
  {
    "id": 84,
    "label": "税率",
    "value": "taxRate",
    "status": 1,
    "orderNo": 18,
    "type_id": 10
  },
  {
    "id": 85,
    "label": "采购员",
    "value": "purchaser",
    "status": 1,
    "orderNo": 19,
    "type_id": 10
  },
  {
    "id": 86,
    "label": "供应商ID",
    "value": "supplierId",
    "status": 1,
    "orderNo": 20,
    "type_id": 10
  },
  {
    "id": 87,
    "label": "剂型",
    "value": "dosageForm",
    "status": 1,
    "orderNo": 21,
    "type_id": 10
  },
  {
    "id": 88,
    "label": "产品类别",
    "value": "productCategory",
    "status": 1,
    "orderNo": 22,
    "type_id": 10
  },
  {
    "id": 89,
    "label": "按病症功能分类",
    "value": "diseaseFunctionCategory",
    "status": 1,
    "orderNo": 23,
    "type_id": 10
  },
  {
    "id": 90,
    "label": "按结算户分类",
    "value": "settlementAccountCategory",
    "status": 1,
    "orderNo": 24,
    "type_id": 10
  },
  {
    "id": 91,
    "label": "是否医保",
    "value": "medicalInsurance",
    "status": 1,
    "orderNo": 25,
    "type_id": 10
  },
  {
    "id": 92,
    "label": "按审方类型分类",
    "value": "prescriptionReviewCategory",
    "status": 1,
    "orderNo": 26,
    "type_id": 10
  },
  {
    "id": 93,
    "label": "最佳结算户",
    "value": "bestSettlementAccount",
    "status": 1,
    "orderNo": 27,
    "type_id": 10
  },
  {
    "id": 94,
    "label": "按经营范围分类",
    "value": "businessScopeCategory",
    "status": 1,
    "orderNo": 28,
    "type_id": 10
  },
  {
    "id": 95,
    "label": "按强效分类",
    "value": "potencyCategory",
    "status": 1,
    "orderNo": 29,
    "type_id": 10
  },
  {
    "id": 96,
    "label": "按是否麻黄碱分类",
    "value": "ephedrineCategory",
    "status": 1,
    "orderNo": 30,
    "type_id": 10
  },
  {
    "id": 97,
    "label": "按资料是否维护分类",
    "value": "dataMaintenanceCategory",
    "status": 1,
    "orderNo": 31,
    "type_id": 10
  },
  {
    "id": 98,
    "label": "按是否处方药分类",
    "value": "rxCategory",
    "status": 1,
    "orderNo": 32,
    "type_id": 10
  },
  {
    "id": 99,
    "label": "按功能主治分类",
    "value": "indicationCategory",
    "status": 1,
    "orderNo": 33,
    "type_id": 10
  },
  {
    "id": 100,
    "label": "是否运动员慎用",
    "value": "athleteCaution",
    "status": 1,
    "orderNo": 34,
    "type_id": 10
  },
  {
    "id": 101,
    "label": "功能疗效",
    "value": "efficacy",
    "status": 1,
    "orderNo": 35,
    "type_id": 10
  },
  {
    "id": 102,
    "label": "按检验报告单分类",
    "value": "inspectionReportCategory",
    "status": 1,
    "orderNo": 36,
    "type_id": 10
  },
  {
    "id": 103,
    "label": "按品种市场情况分类",
    "value": "marketStatusCategory",
    "status": 1,
    "orderNo": 37,
    "type_id": 10
  },
  {
    "id": 104,
    "label": "按有无税票分类",
    "value": "taxInvoiceCategory",
    "status": 1,
    "orderNo": 38,
    "type_id": 10
  },
  {
    "id": 105,
    "label": "按发票类型分类",
    "value": "invoiceTypeCategory",
    "status": 1,
    "orderNo": 39,
    "type_id": 10
  },
  {
    "id": 106,
    "label": "按税收编码",
    "value": "taxCode",
    "status": 1,
    "orderNo": 40,
    "type_id": 10
  },
  {
    "id": 107,
    "label": "商品品名码",
    "value": "productNameCode",
    "status": 1,
    "orderNo": 41,
    "type_id": 10
  },
  {
    "id": 108,
    "label": "服用最小量天数",
    "value": "minDoseDays",
    "status": 1,
    "orderNo": 42,
    "type_id": 10
  },
  {
    "id": 109,
    "label": "服用最大量天数",
    "value": "maxDoseDays",
    "status": 1,
    "orderNo": 43,
    "type_id": 10
  },
  {
    "id": 110,
    "label": "按赠品账务情况分类",
    "value": "giftAccountCategory",
    "status": 1,
    "orderNo": 44,
    "type_id": 10
  },
  {
    "id": 111,
    "label": "按医保品种分类",
    "value": "insuranceVarietyCategory",
    "status": 1,
    "orderNo": 45,
    "type_id": 10
  },
  {
    "id": 112,
    "label": "是否享受优惠",
    "value": "discountEligible",
    "status": 1,
    "orderNo": 46,
    "type_id": 10
  },
  {
    "id": 113,
    "label": "零税率标识",
    "value": "zeroTaxFlag",
    "status": 1,
    "orderNo": 47,
    "type_id": 10
  },
  {
    "id": 114,
    "label": "挂网监测价",
    "value": "listedPrice",
    "status": 1,
    "orderNo": 48,
    "type_id": 10
  },
  {
    "id": 115,
    "label": "门诊限制病种",
    "value": "outpatientRestrictedDisease",
    "status": 1,
    "orderNo": 49,
    "type_id": 10
  },
  {
    "id": 116,
    "label": "统筹医保西药目录",
    "value": "pooledInsuranceWesternCatalog",
    "status": 1,
    "orderNo": 50,
    "type_id": 10
  },
  {
    "id": 117,
    "label": "三同最小单位价",
    "value": "threeSameMinPrice",
    "status": 1,
    "orderNo": 51,
    "type_id": 10
  },
  {
    "id": 118,
    "label": "医保自付比例",
    "value": "insuranceCopayRatio",
    "status": 1,
    "orderNo": 52,
    "type_id": 10
  },
  {
    "id": 119,
    "label": "按骨健康项目分类",
    "value": "boneHealthCategory",
    "status": 1,
    "orderNo": 53,
    "type_id": 10
  },
  {
    "id": 120,
    "label": "按慢病管理分类",
    "value": "chronicDiseaseCategory",
    "status": 1,
    "orderNo": 54,
    "type_id": 10
  },
  {
    "id": 121,
    "label": "按是否退货分类",
    "value": "returnableCategory",
    "status": 1,
    "orderNo": 55,
    "type_id": 10
  },
  {
    "id": 122,
    "label": "按品名码分类",
    "value": "productNameCodeCategory",
    "status": 1,
    "orderNo": 56,
    "type_id": 10
  },
  {
    "id": 123,
    "label": "按中西成药分类",
    "value": "medicineCategory",
    "status": 1,
    "orderNo": 57,
    "type_id": 10
  },
  {
    "id": 124,
    "label": "是否药食同源中药饮片",
    "value": "medicinalEdibleHerb",
    "status": 1,
    "orderNo": 58,
    "type_id": 10
  },
  {
    "id": 125,
    "label": "标准库编码",
    "value": "standardCode",
    "status": 1,
    "orderNo": 59,
    "type_id": 10
  },
  {
    "id": 126,
    "label": "标准库名称",
    "value": "standardName",
    "status": 1,
    "orderNo": 60,
    "type_id": 10
  },
  {
    "id": 127,
    "label": "按医保甲乙分类",
    "value": "insuranceClassCategory",
    "status": 1,
    "orderNo": 61,
    "type_id": 10
  },
  {
    "id": 128,
    "label": "追溯码大码",
    "value": "traceCodeLarge",
    "status": 1,
    "orderNo": 62,
    "type_id": 10
  },
  {
    "id": 129,
    "label": "追溯码中码",
    "value": "traceCodeMid",
    "status": 1,
    "orderNo": 63,
    "type_id": 10
  },
  {
    "id": 130,
    "label": "追溯码小码",
    "value": "traceCode",
    "status": 1,
    "orderNo": 64,
    "type_id": 10
  },
  {
    "id": 131,
    "label": "处方药",
    "value": "01",
    "status": 1,
    "orderNo": 1,
    "type_id": 12
  },
  {
    "id": 132,
    "label": "处方药-外用",
    "value": "0101",
    "status": 1,
    "orderNo": 2,
    "type_id": 12
  },
  {
    "id": 133,
    "label": "处方药-内服",
    "value": "0102",
    "status": 1,
    "orderNo": 3,
    "type_id": 12
  },
  {
    "id": 134,
    "label": "处方药-注射剂",
    "value": "0103",
    "status": 1,
    "orderNo": 4,
    "type_id": 12
  },
  {
    "id": 135,
    "label": "非处方药",
    "value": "02",
    "status": 1,
    "orderNo": 5,
    "type_id": 12
  },
  {
    "id": 136,
    "label": "甲类非处方外用",
    "value": "0201",
    "status": 1,
    "orderNo": 6,
    "type_id": 12
  },
  {
    "id": 137,
    "label": "乙类非处方外用",
    "value": "0202",
    "status": 1,
    "orderNo": 7,
    "type_id": 12
  },
  {
    "id": 138,
    "label": "甲类非处方内服",
    "value": "0203",
    "status": 1,
    "orderNo": 8,
    "type_id": 12
  },
  {
    "id": 139,
    "label": "乙类非处方内服",
    "value": "0204",
    "status": 1,
    "orderNo": 9,
    "type_id": 12
  },
  {
    "id": 140,
    "label": "非药品",
    "value": "03",
    "status": 1,
    "orderNo": 10,
    "type_id": 12
  },
  {
    "id": 141,
    "label": "非药品-医疗器械",
    "value": "0301",
    "status": 1,
    "orderNo": 11,
    "type_id": 12
  },
  {
    "id": 142,
    "label": "非药品-保健食品",
    "value": "0302",
    "status": 1,
    "orderNo": 12,
    "type_id": 12
  },
  {
    "id": 143,
    "label": "非药品-预包装食品",
    "value": "0303",
    "status": 1,
    "orderNo": 13,
    "type_id": 12
  },
  {
    "id": 144,
    "label": "非药品-化妆品",
    "value": "0304",
    "status": 1,
    "orderNo": 14,
    "type_id": 12
  },
  {
    "id": 145,
    "label": "非药品-消毒品种",
    "value": "0305",
    "status": 1,
    "orderNo": 15,
    "type_id": 12
  },
  {
    "id": 146,
    "label": "非药品-其他",
    "value": "0306",
    "status": 1,
    "orderNo": 16,
    "type_id": 12
  },
  {
    "id": 147,
    "label": "中药",
    "value": "04",
    "status": 1,
    "orderNo": 17,
    "type_id": 12
  },
  {
    "id": 148,
    "label": "中药",
    "value": "0401",
    "status": 1,
    "orderNo": 18,
    "type_id": 12
  },
  {
    "id": 149,
    "label": "赠品",
    "value": "05",
    "status": 1,
    "orderNo": 19,
    "type_id": 12
  },
  {
    "id": 150,
    "label": "赠品",
    "value": "0501",
    "status": 1,
    "orderNo": 20,
    "type_id": 12
  },
  {
    "id": 151,
    "label": "券+套组码",
    "value": "0502",
    "status": 1,
    "orderNo": 21,
    "type_id": 12
  },
  {
    "id": 152,
    "label": "其他",
    "value": "06",
    "status": 1,
    "orderNo": 22,
    "type_id": 12
  },
  {
    "id": 153,
    "label": "其他",
    "value": "0601",
    "status": 1,
    "orderNo": 23,
    "type_id": 12
  },
  {
    "id": 154,
    "label": "西药OTC",
    "value": "0101",
    "status": 1,
    "orderNo": 1,
    "type_id": 13
  },
  {
    "id": 155,
    "label": "西药RX",
    "value": "0102",
    "status": 1,
    "orderNo": 2,
    "type_id": 13
  },
  {
    "id": 156,
    "label": "中成药OTC",
    "value": "0201",
    "status": 1,
    "orderNo": 3,
    "type_id": 13
  },
  {
    "id": 157,
    "label": "中成药RX",
    "value": "0202",
    "status": 1,
    "orderNo": 4,
    "type_id": 13
  },
  {
    "id": 158,
    "label": "中药饮片",
    "value": "0301",
    "status": 1,
    "orderNo": 5,
    "type_id": 13
  },
  {
    "id": 159,
    "label": "其他",
    "value": "0401",
    "status": 1,
    "orderNo": 6,
    "type_id": 13
  },
  {
    "id": 160,
    "label": "甲类",
    "value": "甲类",
    "status": 1,
    "orderNo": 1,
    "type_id": 14
  },
  {
    "id": 161,
    "label": "乙类",
    "value": "乙类",
    "status": 1,
    "orderNo": 2,
    "type_id": 14
  },
  {
    "id": 162,
    "label": "可退货",
    "value": "01",
    "status": 1,
    "orderNo": 1,
    "type_id": 15
  },
  {
    "id": 163,
    "label": "不退货",
    "value": "02",
    "status": 1,
    "orderNo": 2,
    "type_id": 15
  },
  {
    "id": 168,
    "label": "乳膏剂",
    "value": "0342",
    "status": 1,
    "orderNo": 0,
    "type_id": 6
  }
]
$seed$);

INSERT INTO public.sys_task ("id", "name", "service", "type", "cron", "every", "limit", "status", "data", "job_opts")
SELECT "id", "name", "service", "type", "cron", "every", "limit", "status", "data", "job_opts" FROM jsonb_populate_recordset(NULL::public.sys_task, $seed$
[
  {
    "id": 6,
    "cron": "0 0 * * * *",
    "name": "模型账户对账(account-reconcile)",
    "type": 0,
    "every": 0,
    "limit": -1,
    "service": "GwAccountJob.reconcile",
    "status": 1,
    "data": null,
    "job_opts": null
  },
  {
    "id": 7,
    "cron": "*/30 * * * * ?",
    "name": "模型密钥授权收敛(grant-converge)",
    "type": 0,
    "every": 0,
    "limit": -1,
    "service": "GwKeyJob.converge",
    "status": 1,
    "data": null,
    "job_opts": null
  },
  {
    "id": 8,
    "cron": "0 */5 * * * ?",
    "name": "模型密钥状态同步(key-status-sync)",
    "type": 0,
    "every": 0,
    "limit": -1,
    "service": "GwKeyJob.statusSync",
    "status": 1,
    "data": null,
    "job_opts": null
  },
  {
    "id": 9,
    "cron": "0 20 * * * ?",
    "name": "模型密钥全量收敛兜底(converge-full)",
    "type": 0,
    "every": 0,
    "limit": -1,
    "service": "GwKeyJob.convergeFull",
    "status": 1,
    "data": null,
    "job_opts": null
  }
]
$seed$);

SELECT setval(pg_get_serial_sequence('public.sys_role', 'id'), COALESCE((SELECT max(id) FROM public.sys_role), 1), EXISTS(SELECT 1 FROM public.sys_role));
SELECT setval(pg_get_serial_sequence('public.sys_menu', 'id'), COALESCE((SELECT max(id) FROM public.sys_menu), 1), EXISTS(SELECT 1 FROM public.sys_menu));
SELECT setval(pg_get_serial_sequence('public.sys_dict_type', 'id'), COALESCE((SELECT max(id) FROM public.sys_dict_type), 1), EXISTS(SELECT 1 FROM public.sys_dict_type));
SELECT setval(pg_get_serial_sequence('public.sys_dict_item', 'id'), COALESCE((SELECT max(id) FROM public.sys_dict_item), 1), EXISTS(SELECT 1 FROM public.sys_dict_item));
SELECT setval(pg_get_serial_sequence('public.sys_task', 'id'), COALESCE((SELECT max(id) FROM public.sys_task), 1), EXISTS(SELECT 1 FROM public.sys_task));
