# zh-TW glossary (Traditional Chinese, Taiwan)

This glossary lists the CNC/CAM terms used in `src/i18n/i18n-zh-tw.js`, so the Traditional Chinese interface stays consistent and can be reviewed term by term. It was produced by AI, not by a native speaker; every zh-TW term below was checked against the translation strings; known mismatches are noted in the row. Native Taiwanese CNC reviewers: please check the rows marked ⚠ first, since those are the least certain. If you change a term here, please change it in `i18n-zh-tw.js` (and the per-file `'zh-TW'` entries) at the same time, so the glossary and the interface stay in sync.

本表列出 Oficina CAM 繁體中文（台灣）介面所用的 CNC／CAM 用語，以台灣加工現場與繁中 CAM 軟體的說法為準，不是簡轉繁。標 ⚠ 的列最沒把握，請優先確認；Notes 欄也列出台灣現場的其他說法，歡迎直接改。

## Tools

| English | Português | zh-TW | Notes |
|---|---|---|---|
| tool | ferramenta | 刀具 | Generic word in messages. |
| cutter / bit (generic) | fresa | 銑刀 | pt "fresa" covers every milling cutter; short labels may use 刀具. |
| flat end mill | fresa de topo reto / fresa reta | 平刀 | Also 平底刀, 平頭端銑刀. "End mill" in general is just 銑刀. |
| ball end mill | fresa esférica | 球刀 | Formal: 球頭銑刀. |
| bull nose (corner-radius) end mill | topo com raio de canto | 圓鼻刀 | Also R 角刀. |
| tapered flat / tapered ball | cônica de topo reto / esférica | 錐度平刀／錐度球刀 |  |
| barrel cutter | fresa barril | 桶形刀 | Also seen as 鼓形刀; rare tool type in Taiwan. |
| V-bit | fresa em V | V 型刀 | Woodworkers also say V 刀. |
| dovetail cutter | fresa rabo de andorinha | 鳩尾刀 | Mainland form is 燕尾刀. |
| keyhole cutter | fresa Keyhole | ⚠ 鑰匙孔刀 | For hanging slots in wood; shop names vary (掛孔刀 etc.). |
| T-slot cutter | fresa Canal T | T 槽刀 | Formal: T 型槽銑刀. |
| custom profile cutter | fresa de perfil personalizado | 成型刀 | Tool profile itself = 刀型. |
| drill / twist drill / center drill | broca / helicoidal / de centro | 鑽頭／麻花鑽／中心鑽 |  |
| tap | macho de roscar | 螺絲攻 | Mainland 絲錐. pt "Macho" alone in joinery = 公榫. |
| thread mill | fresa de rosca | 螺紋銑刀 | Shop talk: 銑牙刀. |
| reamer | alargador | 鉸刀 | Common miswriting 絞刀 is wrong. |
| shank / shank diameter | haste / diâmetro da haste | 柄部／柄徑 | Not 刀柄, which in Taiwan usually means the holder (BT40 刀柄). |
| guide bearing | rolamento | 軸承 | Shop talk: 培林. |
| tip | ponta | 刀尖 |  |
| cutting length (flute length) | corte útil | 刃長 | Long form 有效刃長. |
| stickout | comprimento livre | 伸出長度 | Also 突出長度; mainland 懸伸. |
| tool library | biblioteca de ferramentas | 刀具庫 |  |
| register (a tool, a holder) | cadastrar / cadastro | 建檔 | Buttons that add a tool may say 新增刀具. |
| cutting-data preset | preset | 切削參數組 | Not 預設組, to avoid a clash with "default" (預設). |

## Machining

| English | Português | zh-TW | Notes |
|---|---|---|---|
| operation | operação | ⚠ 作業 | Chosen over 工序 (mainland) and 操作 (too generic). Used everywhere, including counters (已選取 2 個作業). |
| roughing / pre-roughing | desbaste / pré-desbaste | 粗加工／預粗加工 | Also 粗銑. 開粗 is mainland shop talk. |
| finishing | acabamento | 精加工 | Also 精修, 精銑. |
| rest machining | usinagem de resíduos | 殘料加工 | As in Mastercam zh-TW. |
| adaptive clearing | adaptativo | ⚠ 適應性清除 | Mainland 自適應清除; some say 動態銑削. |
| trochoidal | trocoidal | ⚠ 擺線 | Used as 擺線 / 擺線循環 throughout. Shops may say 擺線銑削. |
| pocket (geometry) / island | bolsão / ilha | 凹槽／島嶼 |  |
| cavity | cavidade | 凹穴 |  |
| 2D contour | contorno 2D | 2D 外形 | closed contour = 封閉外形. |
| silhouette (outline of a model) | silhueta | 外輪廓 | Not 投影輪廓. |
| Z-level contour | contorno 3D em Z | 等高外形 |  |
| 3D parallel | paralelo 3D | 3D 平行 | Operation name; Mastercam zh-TW says 平行銑削. |
| constant scallop / scallop height | crista constante / altura de crista | ⚠ 等殘留高度加工／殘留高度 | Names vary by CAM brand; also 殘脊高度, 刀痕高度. |
| facing / face mill | faceamento | 面銑／面銑刀 | Also 銑平面. |
| peck drilling / chip breaking | furação por incrementos (bicadas) / quebra de cavaco | 啄鑽／斷屑 | Peck depth = 啄鑽深度. |
| tapping / rigid tapping | rosqueamento / rosqueamento sincronizado | 攻牙／剛性攻牙 | Mainland 攻絲. Not 同步攻牙. |
| countersink (hole) | escareamento cônico | 錐形沉頭孔 | In Taiwan 沉頭孔 covers both shapes, so 錐形 is added. |
| counterbore / spotface | rebaixo cilíndrico / faceamento localizado | ⚠ 柱形沉頭孔／魚眼 | Spotface is shop talk 打魚眼; formal 孔口平面. |
| chamfer | chanfro | 倒角 |  |
| trace (follow a line) | gravação em linha | 沿線加工 | Also used with dovetail and roundover cutters, so not "engraving". |
| V-carve / photo V-carve | entalhe em V | V 型雕刻 |  |
| land between grooves (photo V-carve) | reserva entre sulcos | ⚠ 溝間留料 | Narrow ridges warning = 細脊. |
| relief | relevo | 浮雕 | pt "alívio" (local pre-clearing) = 局部清料. |
| edge roundover | arredondamento de bordas | 倒圓角 | Roundover bit = 圓角刀. |
| tenon / groove (joinery) | macho / fêmea | 公榫／母榫槽 | Taiwan woodworking: 公母榫; tenon body = 榫頭. |
| holding tabs | guias | ⚠ 連接橋 | Also 留橋, 橋接, 連接點, 微連接; shops differ. |
| links (non-cutting moves) | ligações | 連接移動 |  |
| wall step-up | subida nas paredes | ⚠ 側壁回升 | One string still says 側壁上升高度; align after review. |

## Parameters

| English | Português | zh-TW | Notes |
|---|---|---|---|
| stock | bloco / estoque | 素材 | Also 胚料; mainland 毛坯. |
| rest stock (from previous operations) | estoque das operações anteriores / material restante | 殘料 |  |
| stock to leave / allowance | sobremetal | 預留量 | Also 留量; Mainland 餘量. |
| stepover | passo lateral | ⚠ 側向步距 | Also XY 步進量 (Mastercam zh-TW), 橫向進給; most varied term in Taiwan. |
| stepdown / max stepdown | passo vertical / descida máxima | 每層切深／最大每層切深 | Also Z 向步距, 每層下刀量. |
| feed rate | avanço | 進給 | F word; units stay mm/min. |
| feed per tooth | avanço por dente | 每刃進給 | Mainland 每齒進給. |
| spindle / spindle speed | spindle / rotação | 主軸／主軸轉速 | RPM stays. |
| radial engagement (ae) | carga radial | 徑向切削量 | 切深 is reserved for depth; mainland 吃刀量 avoided. |
| pass / passes | passada / passagem | ⚠ 刀次 | Shops count 刀 (精修兩刀). Pass count = 刀次數. |
| plunge | mergulho | 垂直下刀 | Center cutting = 可垂直下刀. |
| ramp entry | rampa | ⚠ 斜坡下刀 | Also 斜插下刀 (Mastercam zh-TW), 斜線下刀. |
| helical entry | hélice | 螺旋下刀 | Helix diameter = 螺旋直徑. |
| lead-in / lead-out | aproximação / afastamento | 進刀／退刀 |  |
| retract / short retract | retração / retração curta | 提刀／短距提刀 | Not 退刀 (that is lead-out); mainland 抬刀. |
| safe height | Z seguro / altura segura | 安全高度 |  |
| compensation | compensação | 補正 | Mainland 補償; cutter compensation G41/G42. |
| tolerance | tolerância | 公差 |  |
| wall / floor | parede / fundo | 側壁／底面 |  |
| undercut | reentrância | 倒勾 | Mainland 倒扣. |
| pilot hole | pré-furo | 預鑽孔 | For tapping also 底孔. |
| spoilboard | placa de sacrifício | 犧牲板 | Also 墊板. |

## Machine & workholding

| English | Português | zh-TW | Notes |
|---|---|---|---|
| machine | máquina | 機台 | Mainland 機床. |
| setup (machining setup) | configuração / montagem | 加工設定 | App preferences = 設定. |
| workholding (clamping a part) | fixação | 夾持 | Mainland 裝夾. |
| fixtures / clamps | fixadores | 夾治具 | Short form 夾具; router shops say 壓板. |
| work zero / coordinates | zero de trabalho / coordenada | 工件原點／座標 | G54 stays. |
| work offset (G54–G59) | origem G54–G59 | 工件座標系 | Used for the G54–G59 choice; G-codes stay. |
| set tip zero (touch off) | zerar a ponta | ⚠ 刀尖對刀 | Also 對刀, Z 軸歸零, 設零點; 歸零 alone suggests machine home. |
| tool holder | porta-ferramenta | 刀把 | Some shops say 刀柄; we keep 刀柄 out to avoid confusion with shank. |
| tool assembly (holder + tool) | montagem | 刀具組件 | Tab label: 組裝. |
| collet | pinça | 筒夾 | Also ER 筒夾. 夾頭 usually means a drill chuck. |
| coolant / flood (M8) | refrigeração / inundação | 切削液／⚠ 澆注 | Also 冷卻液. Flood may read better as 大量切削液. M8/M9 stay. |
| 3-axis / A axis / rotary axis | 3 eixos / eixo A / rotativo | 3 軸／A 軸／旋轉軸 | Shop talk: 三軸, 第四軸. |
| indexed (3+1) | indexado | 分度 | 3+1 stays. |
| simultaneous (G93) | simultâneo | 同動 | Mainland 聯動. |
| A-axis rollover | retorno automático de A | 角度自動歸零 | A axis wrapping back to 0° after each turn. Some strings paraphrase it (自動歸回 0°). |
| circular / longitudinal (rotary passes) | circular / longitudinal | 圓周／縱向 |  |
| part orientation | orientação da peça | 擺放方向 | Rotate part = 旋轉工件. |
| dry run | teste no ar / em vazio | 空跑 | Also 空車. |

## Simulation

| English | Português | zh-TW | Notes |
|---|---|---|---|
| simulation | simulação | 模擬 | Mainland 仿真. |
| material removal | remoção | 切除 | Simulated removal = 模擬的材料切除. |
| collision (check) | colisão | 碰撞 | Also 干涉檢查. |
| reach analysis | análise de alcance | ⚠ 刀長可達性分析 | No settled term. Tool reach = 可達範圍. |
| mesh / height map | malha / mapa de alturas | 網格／高度圖 | Height grid = 高度網格. |
| support mesh | malha de apoio | 輔助網格 |  |
| verify / check | verificar / conferir | 驗證／檢查 | "Confira…" = 請檢查…. |

## NC & files

| English | Português | zh-TW | Notes |
|---|---|---|---|
| toolpath | percurso / trajetória | 刀具路徑 | Short labels: 路徑. Not 刀路 (mainland) and never 刀徑 (= tool diameter). |
| post-processor | pós-processador | 後處理器 | Short: 後處理. |
| NC program / G-code | programa NC / G-code | NC 程式／G-code | Mainland 程序. |
| tool change / tool number | troca de ferramenta / número T | 換刀／刀號 | M6, T1 stay. Manual tool change = 手動換刀. |
| rapid move | avanço rápido / deslocamento rápido | 快速移動 | G0 stays. |
| exact stop (G61) | parada exata | ⚠ 精確停止 | Taiwan controller manuals may say 確實停止 or 正確停止. |
| macro | macro | 巨集 | Mainland 宏. |
| export / import | exportar / importar | 匯出／匯入 | Mainland 導出／導入. |
| view (3D viewport) | vista | ⚠ 視圖 | As in 前視圖／等角視圖 (22 strings). Some Taiwan CAD software says 檢視 or 視窗 for the 3D area; tell me if you prefer that. |
| lead-in (reamer/drill entry) | entrada (do alargador) | 導入部 | Machining sense of 導入, not "import". |
| file / save | arquivo / salvar | 檔案／儲存 | Mainland 文件／保存. |
| document (SolidCraft CAD) | documento | 文件 | Only for CAD documents; computer files stay 檔案. |

## Interface

| English | Português | zh-TW | Notes |
|---|---|---|---|
| project | projeto | 專案 | Mainland 項目. |
| application | aplicativo | 應用程式 | Kept apart from NC 程式. |
| model | modelo | 模型 | Update model = 更新模型. |
| part / workpiece | peça | 工件 |  |
| edge / face / vertex | aresta / face / vértice | 邊／面／頂點 |  |
| chain | cadeia | 串連 | As in Mastercam zh-TW. |
| layer (DXF) | camada | 圖層 | Machining layers = 分層. |
| select / selection | selecionar / seleção | 選取 | Mainland 選擇. |
| settings / default | configurações / padrão | 設定／預設 | Mainland 設置／默認. |
| tab (UI) | aba | 頁籤 |  |
| millimeter | milímetro | 公釐 | Values always use mm. |
| compatible / supported | compatível / suporta | 相容／支援 | Mainland 兼容／支持. |

## Conventions

- **Placeholders and codes stay unchanged.** `{n}`, `{x}`, `%s` and `${…}` are kept exactly; their order may move to fit Chinese word order. G/M/T/F/S words (G54, G49, G61, G64, G93, M6, M8, T1), axis letters (X, Y, Z, A), controller names (GRBL, Mach3, LinuxCNC, Estlcam, FluidNC, DDCS) and file formats (STL, STEP, DXF, SVG, `.ofcam`) are not translated.
- **NC comments are English.** Comments written into the exported G-code stay in English for zh-TW, as for Russian and Turkish, because many controllers cannot display CJK characters.
- **Full-width punctuation** in Chinese sentences: ，。：；？！「」（）…. Quoted UI labels use 「」. Exception: in fragments that the code joins with numbers or names, keep half-width `( )` so they pair with the other piece, and do not add a full stop or colon of your own. Separators such as ` · `, `→` and `/` stay as in the source.
- **Space between Chinese and Latin letters or numbers**: `V 型刀`, `3 軸`, `G54 中`, `0.5 mm`. No space before full-width punctuation.
- **Address the user as 您**, never 你. Instructions are usually imperative with 請 (請檢查…).
- **Numbers and units**: decimal point, not the Portuguese comma (`0,001 mm` → `0.001 mm`). Units stay as symbols (mm, mm/min, m/min, RPM, °, s); in running text the unit name is 公釐, not 毫米. Axis counts use Arabic numerals (`3 軸`, `3+1`), and `3D` stays `3D`.
- **Taiwan word forms**, not Mainland ones: 程式 (not 程序), 座標 (not 坐標), 檔案 (not 文件, except a CAD document), 專案, 匯出／匯入, 補正, 預留量, 素材, 機台, 模擬, 韌體, 巨集.
