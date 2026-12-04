# 套牌输入来源使用记录

本记录绑定 `deck-import-sources@1` 与现行管理端导入实现（`src/modules/deck-management/import/`）。仅覆盖本地、个人、非商业的单副套牌导入，不授予批量收集、镜像、公开再分发或商业托管权限；用户公开牌表不会自动进入 Corpus 或用于模型开发。

## 1. 支持直读的公开来源（`POST /api/decks/import`）

### Archidekt（单次公开 deck endpoint）
- **入口**：`https://archidekt.com/api/decks/<id>/?format=json`（仅按用户显式提供的单副链接请求一次）。
- **条款依据**：[开发者公开回复](https://archidekt.com/forum/thread/2832338)（允许使用 deck endpoint，不承诺稳定文档且存在限流）与[通用条款](https://archidekt.com/terms)，仅限单副套牌导入。
- **保留范围**：套牌名、五分区的牌名/数量/版本/标签/finish、来源 URL、时间与响应哈希；上游价格、评分、Oracle Tags、combo、评论与图片字节均不进入导入 DTO 或评估输入。

### MTGGoldfish（个人纯文本导出）
- **入口**：`https://www.mtggoldfish.com/deck/download/<id>`（对应 Download → Text File，不抓取页面/图片/价格）。
- **条款依据**：[Terms of Use](https://www.mtggoldfish.com/policies/terms-of-use)（`for your personal use only`，个人非商业用途；若未来托管或商用须重新确认授权）。
- **指挥官处理**：导出无指挥官标记时保留主牌张数并提示用户手动选择，严禁猜测指挥官。

## 2. 要求用户主动导出的来源（`EXPORT_REQUIRED`）

**Moxfield、TappedOut、Deckstats** 在 `POST /api/decks/import` 发起网络请求前即返回 `EXPORT_REQUIRED`，引导用户通过粘贴文本或上传文件导入，绝不执行自动浏览器抓取、cookie 读取或反爬绕过：
- **Moxfield**：`terms` 页面未取得自动抓取许可；支持用户导出的 `Copy for Moxfield`（首 1/2 行指挥官规则，显式分区优先）与 `moxfield-plain`（末区块自动读取 1/2 位指挥官，保留原始空行）。
- **TappedOut**：条款 §2(e) 限制自动工具获取，仅支持本地文件/文本导入。
- **Deckstats**：未归档充分自动导入许可，保持用户主动导出。
- **其他文本来源**：另支持 `mtgch-english`（首区块 1/2 指挥官）与 `mtgso-text`（末区块 1/2 指挥官）等版本化导出规范（`deck-export-profiles@1`）。

## 3. 印刷匹配与文件格式边界

- **印刷策略**：
  - `source-printing@2`：将 Moxfield `PLIST` 识别为 `PLST` 别名，先精确匹配编号，未命中时仅放宽编号在同 Oracle/英文 `PLST` 中择唯一或快照期内最新已发售者（零候选报错；精确 `printingId` 与其他系列严格校验）；
  - `latest-released-english-paper@1`：无版次时按 `games` 含 `paper`、`digital=false` 筛英文纸牌并选快照日期内最新已发售者（自然跳过数字专属系列如 `PIO`，不维护黑名单）。
- **文件格式**：支持纯文本、ManaBox/通用 CSV、MTGO `.dek` 有界 XML 子集与 Cockatrice 导出格式；未引入 GPL 代码或额外语言运行时。
- **失败规则**：无自动重试、转址、镜像、cookie 转发或失败 fallback；私有/删除/限流/解析错误/缺卡均明确报错且禁止带错保存。
