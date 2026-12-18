type MenuNode = { id: number, name?: string, path?: string, component?: string, permission?: string, children?: MenuNode[] }
type MenuSelection = number[] | { checked: number[] } | undefined

/** 团队概览仍在菜单管理中维护，但角色只能通过管理团队文件获得它。 */
export function getRoleAssignableMenuTree<T extends MenuNode>(menus: T[]): T[] {
  return menus
    .filter(menu => menu.path !== '/netdisk/overview' && menu.component !== 'netdisk/overview')
    .map(menu => ({
      ...menu,
      name: menu.permission === 'netdisk:manage:all' ? '管理团队文件（含团队概览）' : menu.name,
      ...(menu.children && { children: getRoleAssignableMenuTree(menu.children) }),
    }))
}

/** 只回显已授权的末级节点，由联动树推导上级全选或半选，避免父菜单扩大按钮授权。 */
export function getRoleMenuCheckedKeys(menuIds: number[], menus: MenuNode[]): number[] {
  const selected = new Set(menuIds)
  const checked: number[] = []
  const visit = (nodes: MenuNode[]) => {
    for (const node of nodes) {
      if (node.children?.length) visit(node.children)
      else if (selected.has(node.id)) checked.push(node.id)
    }
  }
  visit(menus)
  return checked
}

/** 保存全选节点并补齐半选的上级菜单，保留页面路由所需的层级。 */
export function resolveRoleMenuIds(selection: MenuSelection, menus: MenuNode[]): number[] {
  const selected = new Set(Array.isArray(selection) ? selection : selection?.checked ?? [])
  const visit = (nodes: MenuNode[]): boolean => {
    let hasSelected = false
    for (const node of nodes) {
      const childSelected = visit(node.children ?? [])
      if (selected.has(node.id) || childSelected) {
        selected.add(node.id)
        hasSelected = true
      }
    }
    return hasSelected
  }
  visit(menus)
  return [...selected]
}
