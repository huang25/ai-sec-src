/** 团队概览是管理团队文件的关联入口，不接受独立角色授权。 */
export const TEAM_OVERVIEW_PATH = '/netdisk/overview'

export function isTeamOverviewMenu(menu: { type: number, path?: string, component?: string }): boolean {
  return menu.type === 1 && (menu.path === TEAM_OVERVIEW_PATH || menu.component === 'netdisk/overview')
}
