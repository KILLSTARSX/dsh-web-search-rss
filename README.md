# dsh-web-search-rss

[![下载量](https://img.shields.io/github/downloads/KILLSTARSX/dsh-web-search-rss/total?label=%E4%B8%8B%E8%BD%BD%E9%87%8F&color=blue)](https://github.com/KILLSTARSX/dsh-web-search-rss/releases)

给 DSH 用的联网搜索插件。它往 `ctx.web` 注册一个搜索源（id `rss`），宿主的 `web_search` 走它，设置页里也能单独测。

搜索有两条路：

- **RSS**：读 cn.bing / bing / google 的结果页。不用填 Key，不按次收费。
- **API**：调现成的搜索接口。默认借 DSH 已经注册的搜索提供方（一般是 DS 官方 Search API，记在你自己的 DSH 账号上），不用另贴 Key；也可以接 Brave、Tavily、Serper，或者任何返回 JSON 的接口。

平时走哪条看「优先走 RSS」这个开关。开着 RSS 时也不是只认网页结果：抓取失败、条数太少或者明显跑题，可以按设置改试已经启用的 API 频道。回退细节在[下面](#rss-不够用时怎么办)。不想让 API 产生费用，把回退关掉就行。

## 装

推荐：

```sh
dsh plugin --profile <profile> add link:/path/to/dsh-web-search-rss
```

手动装的话，把包放进 profile 的 `node_modules`（软链也行），在 profile 的 `cordis.patch.yml` 里插一行：

```yaml
- insert:
    - id: web-search-rss
      name: dsh-web-search-rss
      config:
        useRss: true
```

插件自带的 patch 里有一份完整配置，手动装时整段省略也能跑，默认值都齐。

再把 web 服务的搜索源指过来：

```yaml
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    searchProvider: rss
```

装完重启一次 DSH。宿主那半边、`/api/web-search-rss` 和设置页都是启动时装配的。

## 设置页

装好后在 设置 → 联网搜索。能改的东西：

- 用 RSS 还是 API；用 RSS 时，结果不够要不要改试 API 频道、最少要几条
- API 全部失败时要不要退回 RSS
- 频道的启用、地址、Key、Key 所在的环境变量，自定义接口的请求方法 / 认证头 / 字段名
- 引擎、自动检测、广告屏蔽、官网鉴别、严格模式、远程域名表
- 中文翻译、结果条数、调试开关

每个频道都有「测试」按钮，填个词就能看它通不通。内置频道只解析凭证，不发请求，不花钱；其他频道会真打一次接口。改完立刻生效。

设置页走宿主侧的 `/api/web-search-rss`：

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/status` | 当前配置、引擎、网络状态、频道清单（Key 打码） |
| POST | `/config` | 存一份 patch，原子写 |
| POST | `/detect` | 重跑本地网络检测 |
| POST | `/vet-urls` | 用官网库判一组 URL |
| POST | `/probe` | 跑一次测试搜索，带诊断 |
| POST | `/channel-test` | 单测一个频道；`dryRun` 只解析凭证 |

## RSS 不够用时怎么办

由 `apiFallbackOnLowQuality` 管着，默认开。开着时，RSS 结果在交回宿主前会过下面几项检查：

- 这次抓取有没有成功。所有引擎都失败或者一条可用结果都没有，算没过。
- 返回的条数够不够。阈值是 `rssMinResults`，默认 3 条；调用方这次要的条数更少时，按调用方的来。
- 结果和查询有没有共同的关键词。英文按单词比；中文先去掉「请问」「是什么」这类壳，再取相邻两个字的小片段。标题、摘要、链接里命中任意一个就算相关。查询里全是虚词、没东西可比时，算通过。

没过检查，就按顺序试已经启用的 API 频道，第一个给出非空结果的就用它。频道全部失败或者一个都没启用，则退回 RSS 原来的结果；如果 RSS 自己就是报错退出的，把那个原始错误抛给宿主。

`apiFallbackOnLowQuality` 关掉后，以上三项都不再触发回退：RSS 返回什么就给宿主什么，失败了就报错，不碰任何 API 频道。这时 `rssMinResults` 也不起作用。

注意走 API 通道可能计费，尤其是默认借用的 DSH 内置搜索。用不用回退、阈值定多少，按自己的账号情况填。

## 三个引擎

```
cn-bing   https://cn.bing.com/search   默认
bing      https://www.bing.com/search
google    https://www.google.com/search
```

没有百度、搜狗、360，也没有浏览器引擎聚合。国内这几家的广告位和跳转太多，抓下来的结果不好用；上面三家至少结构稳定。

开着自动检测时，插件会看本机的代理环境变量和虚拟网卡 / 隧道网卡。判断有外网出口就按 google → bing → cn.bing 的顺序试，没有就先用 cn.bing。检测只在本地做，不发请求，`available()` 里也不会卡住。

设置里手选 bing 或 google，会把它直接排到最前。想在外网环境里固定用 cn-bing，得把自动检测关掉。

## 广告屏蔽

规则分四层：

- 广告和追踪域名，如 doubleclick.net、googlesyndication.com、adnxs.com、taboola.com、outbrain.com、popads.net
- 点击追踪路径，如 `/aclick`、`/aclk`、`/ck/a`、`/pagead/`
- 点击 ID 参数，如 msclkid、gclid、fbclid、yclid
- 必应和谷歌自己的赞助块

必应的赞助结果带 `b_ad` 标记，自然结果是 `b_algo`，解析时只认后者，赞助块混不进来。默认开，可以关。

## 官网鉴别

用来分开真官网和仿冒下载页，省得每次自己盯域名。整个判断在本地做：

```
库里的可注册域   直接放行，排序稍微加一点
不认识的域       过一遍规则，标记并降权
高风险的域       丢掉
严格模式         只留库里的
```

判断依据：用一张精简的公共后缀表切出可注册域，再看 punycode / 非 ASCII 同形字、和库里品牌名的编辑距离（仿冒）、常被滥用的 TLD、短链、IP 直连、主机名里出现 login / verify / secure 这类词。

内置库覆盖语言、工具链、厂商、云服务、包仓库和文档站。也可以给一个 `trustedDomainsUrl` 拉远程表，JSON 数组、一行一个主机名、或 Tranco 那种 `rank,domain` CSV 都认，默认关。

设计时参考的上游：

- https://publicsuffix.org/list/ 可注册域边界
- https://tranco-list.eu/ 抗刷的域名排名
- https://github.com/microsoft/winget-pkgs 每个软件的官方安装包地址
- https://github.com/ScoopInstaller/Main manifest 里的 homepage 和 url
- https://github.com/Homebrew/homebrew-cask cask 里的 homepage 和 url

这套东西只是排序和过滤的辅助，别当安全保证。插件本身不下载任何东西，也没有可执行文件落盘。

## 中文查询

必应和谷歌对短英文关键词很给面子，对中文长句就烂成词典页和学历广告。所以中文查询会先去掉「请问」「是什么」这类壳，整句翻成英文，再压成关键词去搜；整句翻不动才退回逐段翻译。结果回来后再翻回中文，优先用会话模型一次翻完，不行就按标题走 MyMemory。翻译全挂时就用原文搜，搜索不会因为翻译失败而报错。

MyMemory 是免费公共接口，量大时会限流。翻译开关可以关。

## 已知限制

RSS 模式的质量取决于对面给不给。必应对非浏览器客户端有时只按一个关键词返回，搜 `model rocket kit` 会给你一堆 Microsoft 文档；谷歌的 HTML 有时是个 JS 空壳。所以 RSS 适合兜底和零成本场景，要稳定就配一个 API 频道。

「结果离题」那条检查只看字面命中，不懂同义词，也不做语义判断。查询词太泛或者翻译后的结果用词不同，它都可能判错。它只是尽量把明显跑题的 RSS 结果交给 API，不保证每次都判对；介意的话把 `apiFallbackOnLowQuality` 关掉。

API 模式下，频道失败且开着 `apiFallbackToRss` 时，这次搜索会退回 RSS，诊断里记一笔。关掉它，失败就是失败，方便排查。这个开关只管 API → RSS；RSS → API 是上一节那套，两个方向互不影响。

## 配置

默认值：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| useRss | true | true 优先读 RSS，false 只走 API 频道 |
| apiFallbackOnLowQuality | true | RSS 抓取失败、条数不足或结果离题时，改试已启用的 API 频道；false 则完全不回退 |
| rssMinResults | 3 | RSS 至少要有几条，默认 3，范围 1..20；只在上面这个开关打开时生效 |
| apiFallbackToRss | true | API 全挂了还回 RSS |
| engine | cn-bing | cn-bing / bing / google |
| autoNetwork | true | 本地检测外网出口 |
| blockAds | true | 广告位过滤 |
| checkOfficial | true | 官网库鉴别 |
| strictOfficial | false | 只留库内域名 |
| trustedDomainsUrl | 空 | 远程域名表 |
| maxResults | 10 | 1..20 |
| translate | true | 中文查询桥 |
| debug | false | 诊断日志 |

优先级：默认值 < patch 里的 config < 保存下来的 config.json。写配置用临时文件加 rename，不会写坏。`DSH_WEB_SEARCH_RSS_CONFIG` 可以换配置文件路径，测试用。

`apiChannels` 只存在 config.json 里。它可能带明文 Key，所以不从 patch 下发，`/status` 也不回传，只给 `hasKey` 和打码预览。Key 输入框留空表示沿用已存的值。

## 开发

```sh
npm test
```

用 node:test，假 fetch，临时配置文件，不碰网络，也不碰你真实的配置。插件本身零第三方依赖，只用 `node:` 内置模块。

## 许可

MIT，见 LICENSE。

KILL-STAR SX · https://github.com/KILLSTARSX

<!-- mark: KILL-STAR SX / KILLSTARSX -->
