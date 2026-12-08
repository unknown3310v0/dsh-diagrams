// 聚合包 Host 半：本包**不含任何功能代码**。
//
// 它的全部作用是在 cordis.patch.yml 里一次挂上两个真实插件，从而提供三种装法：
//   1. 装 dsh-diagrams              → Mermaid + PlantUML 都可用，可各自 disabled
//   2. 装 dsh-diagrams-mermaid      → 只有 Mermaid
//   3. 装 dsh-diagrams-plantuml     → 只有 PlantUML
//
// 为什么要有这个空壳：DSH 的 bundle 机制靠「包 + patch 文件」挂插件，
// 而一个包只能声明一份 patch。想让用户一次装齐，就必须有一个只负责聚合的位置；
// 直接让用户分别装两个包也可以，但那不是"一键"。
//
// 注意：不要在这里读文件、注册路由或做任何初始化。功能全在两个子包里，
// 这个包一旦有逻辑，就会出现"装聚合包"和"装子包"行为不一致的问题。

export const name = 'dsh-diagrams'
export const inject = []
