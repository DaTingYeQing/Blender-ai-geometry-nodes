# 工具参数表

> 手改本文件后运行 `node scripts/dev/schema-md.mjs --sync` 写回 fields.ts。
> 表格行的顺序必须与 fields.ts 一致，不要增删行；增删字段请直接改代码。
> 必填列只写「是」或「否」；单元格里的 `<br>` 表示换行。

## blender_run
说明：把一段 Python 代码（expr）或一个脚本文件（script）送进 Blender 后台执行。<br>自动读 workflow_state.json 里的工作档（Pi Flow 内查当前 flow，终端模式查工作区），跑完存回它（不用传 read/save）。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| expr | 否 | Python 代码，支持多行/中文。例：import bpy; print(bpy.data.node_groups.keys()) |
| script | 否 | 脚本文件路径（与 expr 二选一），相对路径按工作区算，绝对路径也可 |

## blender_build
说明：所有参数都按字段填。<br>引用规则：节点一律用 name；同 idname 多个节点也用 name 区分。<br>不确定接口先 node_find/node_full 查准再填。<br>bind 只挂已有节点组：物体名或组名写错不会自动新建，直接在报错里列出工程中可用的名字。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 是 | 本次要做的操作。add=建节点 / del=删节点 / link=连线 / unlink=断线 / set=设值或改属性 / interface=建组边界接口 / add_item=给 zone 加携带项 / bind=把物体挂到几何节点组 |
| group | 是 | 必填。节点组名。add / interface 组不存在时会自动新建；bind 不会（组名错会列出工程里的几何节点组）。 |
| add_node | 否 | mode=add：要建的节点 idname |
| del_node | 否 | mode=del：要删的节点 name 或唯一 idname |
| link_node | 否 | mode=link：要连的线，四个字段都填。 |
| unlink_node | 否 | mode=unlink：要断的线。四个字段都填 = 断这一根线；只填 to_node + to_socket = 断该输入上的线。 |
| set_node | 否 | mode=set：改一个值，每条一个对象。socket 与 prop 二选一（都填 / 都不填都报错）：socket = 接口默认值（含组边界接口）；prop = 节点自身属性（见 prop 说明）。 |
| interface_node | 否 | mode=interface：建组边界接口，每条一个对象。 |
| add_item_node | 否 | mode=add_item：给 zone 输出节点加携带项，每条一个对象。 |
| bind_node | 否 | mode=bind：要挂到 group 上的物体 name 数组，如 ["Cube"]。 |

## blender_data
说明：数据探针：改值 → 双轮烘焙 → room.diff。<br>两种模式：geometry 给一个带几何输出的节点 name（脚本抓它上游闭包、烘出该几何输出、比改值前后）；numeric 给一串节点插座，只读这些 socket 的数值。<br>geometry 只吃几何节点，numeric 只吃标量/向量字段。<br>sets 只在 geometry 单帧模式生效。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 否 | geometry=看几何变化；numeric=只读数值 |
| group | 是 | 要烘焙的目标几何组名 |
| object_name | 否 | 挂该组的物体名 |
| output_node | 否 | mode=geometry：带几何输出的节点 name |
| node | 否 | mode=numeric：要读数的插座，每个插座一个对象。 |
| to | 否 | 结束帧（整数）。与 from 组成采集区间，最多 15 帧；不填则只采集单帧。 |
| from | 否 | 起始帧（整数，不填=1）。只测单帧时 from 和 to 填同一个数。 |
| set | 否 | 改值轮：先设这些值再烘一次，和原值那轮对比。仅 geometry 模式生效。 |
| out_dir | 否 | 烘焙输出根目录；省略用默认（工作区 bd_run_<时间戳>） |

## blender_fit
说明：黑盒参数拟合：给一份参考模型，让生成结果的网格字段接近它。<br>target 是参考模型/网格文件（可用 bpy export 导出的 PLY），全部字段自动提取、逐字段归一化后按组打分。<br>有 target 时忽略 script/script_stage/params；没有 target 才跑 script（分段网格脚本：STAGES + build(**params, stage=None)）。<br>单次运行，不继承旧 study；目标/场景/搜索空间都没变时，会用上次的最优参数热启动。<br>只能写「当前启用、未连线」的输入 socket。<br>（几何/字符串/菜单/材质等）会被拒绝。<br>角度类插口（subtype=ANGLE）对外一律用「度」。<br>output_node 是导出几何的节点；inputs 每项可写 node 指向其它节点（同一个节点组里）。<br>fixed：把某些输入定死、不参与搜索。<br>单轮求值失败只计数并在报告里给出原因。<br>返回只给结论、偏差最大的字段和报告/产物路径，完整 trial 在报告 JSON 里。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| blend_path | 否 | 要拟合的 .blend。不填 = 从工作区/当前 flow 的 workflow_state.json 取 |
| object_name | 是 | 物体 name |
| group | 是 | 物体上的几何节点修改器名（必须已存在） |
| output_node | 是 | 导出几何的节点 name（也是 inputs 的默认节点） |
| target | 否 | 参考模型/网格文件路径（.ply / .obj / .glb），也可以是 bpy export 导出的 PLY；给了 target 就忽略 script/script_stage/params |
| script | 否 | 没有 target 时用：生成参考数据的 .py（分段脚本协议：STAGES + build(**params, stage=None)） |
| script_stage | 否 | 脚本 STAGES 里的段名，如 seeds / cells / parts；不填 = 最后一段 |
| params | 否 | 脚本 SCHEMA 参数的具体值，如 {"n":24,"eps":0.003}；不填 = 用 SCHEMA 默认值 |
| inputs | 否 | 要搜索的输入口，如 [{"node":"Noise Texture","socket":"Scale","min":0.1,"max":3.0}] |
| fixed | 否 | 不搜索、每轮写死的输入，如 [{"node":"Noise","socket":"Scale","value":2.0}]；socket 必须未连线，不能和 inputs 重叠 |
| min_diff | 否 | 只列出偏差大于这个百分比的字段（默认 5，单位 %） |

## blender_math
说明：把数学表达式编译成 Blender 数学节点组。<br>用法：先 mode=eval 用纯 Python 试算确认公式，再 mode=build 进 Blender 建出来。<br>math_expr 直接写数学式子（sin(x) * 2 + y、sqrt(abs(x))、dot(a, b) + length(c)）；标量用 type=math，矢量用 type=vector_math。<br>变量只在封装子组里建输入接口、结果只连子组输出，顺序按变量在表达式里出现的先后（length(hi - lo) * precision → hi, lo, precision）。<br>数学节点封装在一个子组里，指定的 group 中会放一个 Group 节点，它只会创建节点组，输入/输出用 blender_build 连。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 是 | eval=先算数值验证公式；build=编译并进 Blender 建出节点组 |
| type | 否 | 表达式类型：math=标量（默认）；vector_math=矢量 |
| math_expr | 是 | 数学表达式，自然写法如 sin(x) * 2 + y、dot(a, b) + length(c)。eval 和 build 都要填（两次调用之间无状态，build 必须把同一个表达式再填一次）。 |
| inputs | 否 | 输入值数组，如 [{"x": 0.5, "y": 1.0}]。eval 必填；build 用于类型推断（或改用 socket_type 显式指定）。 |
| socket_type | 否 | mode=build 可选：显式指定变量类型，如 [{"name":"x","type":"float"},{"name":"v","type":"vector"}]。优先级高于 inputs 推断，给了它 build 就不用抄 inputs。写了 vector 的变量会建成矢量接口。 |
| group | 否 | mode=build 必填：要在哪个节点组里建数学节点（不存在会自动新建）。不指定则报错。 |
| node_name | 否 | mode=build 必填（eval 不用填）：主组里那个数学节点的 name，自己起个短代号，压到 20 个字符以内。实际名以返回值为准。 |

## blender_screen
说明：只读查节点树。<br>  overview: 返回全节点清单。<br>  detail: 返回指定节点的全部接口+每根线连到哪；<br>node 里每条是 name（Blender 唯一名）或 idname ；同 idname 多个时用 name 区分。改树用 blender_build。<br>工作档: 自动读 workflow_state.json（Pi Flow 内查当前 flow，终端模式查工作区）。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| group | 是 | 必填。要查的节点组名。 |
| detail | 否 | overview=只看节点清单；detail=看指定节点的接口和连线（默认，需给 nodes） |
| node | 否 | detail 模式必填：节点 name 或 idname 数组，同 idname 多个时用 name 区分 |

## bpy
说明：Blender 几何探针：按「物体 + 几何节点修改器 + 节点」取网格/点云摘要或导出网格。<br>from_blend：导出指定节点的几何并算 meshkit 全部字段；export：导出成 PLY（可直接喂给 blender_fit 的 target）。<br>from_blend 时 summary 必填：填 mesh 或 pointcloud。<br>对比验收：额外给 script 时自动对比 blend 节点输出与程序化脚本的指定段，逐字段给差异；此时 script_stage、output_name 和 summary 也必须填。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 是 | from_blend=导出并取摘要；export=导出 PLY |
| blend_path | 是 | .blend 文件路径 |
| object_name | 是 | 物体名 |
| group | 是 | 物体上的几何节点修改器名 |
| output_node | 否 | mode=from_blend / export：从哪个节点的输出取几何 |
| summary | 否 | mode=from_blend 必填：要 mesh 或 pointcloud |
| frame | 否 | 取第几帧（可选） |
| script | 否 | 对比验收：程序化网格脚本 .py（SCHEMA + STAGES + build）；给了它就必须同时填 script_stage、output_node 和 summary |
| script_stage | 否 | 对比验收必填：脚本 STAGES 里的段名，如 seeds / cells / parts |
| params | 否 | 脚本参数覆盖（可选），如 {"n": 24, "t": 1.0} |

## covtrace_run
说明：调用边差分：得到「这个节点的大致内部函数」。<br>必填：blend_path / object_name / group / node。<br>触发一次求值后直接退出，不保存工程，跑完只回 diff.json 的绝对路径。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| blend_path | 是 | .blend 工程路径 |
| object_name | 是 | 物体名 |
| group | 是 | 几何节点修改器名 |
| node | 是 | 要探测的节点（ idname ） |
| output_name | 否 | 输出目录名。不填则从 node 推导（纯中文会变成 cov_<hash8>） |
| force | 否 | 同参数已跑过时覆盖（默认 false，会报错） |
| keep_all | 否 | coverage.json 不过滤路径（默认只留 source/ + intern/） |
| keep_cache | 否 | 每个节点保留最近 N 个 cache，0=不清理（默认 5） |

## mesh_view
说明：打开网格脚本的交互预览窗口（pyvista 滑块面板）：自动按 SCHEMA 生成控件，拖参数全量重跑 build。<br>窗口是独立进程，调用立刻返回，不占用 agent；用户关掉窗口才退出。<br>脚本要求：模块级 SCHEMA + STAGES，入口 build(**params, stage=None)；参数初值用 SCHEMA 的 default。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| script | 是 | 要预览的 .py 路径（绝对路径，或相对当前目录/工作区）；只需这一个参数 |

## node_find
说明：拿英文词(功能/名字)，找出对应的节点 idname。不知道节点确切 idname 时用

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| keyword | 是 | 英文搜索词，如 rounding / set position / color |

## node_full
说明：拿节点的 idname，直接返回它的预生成精简 JSON。<br>stdout 就是完整数据。重点看：<br>runtime_sockets（插口 identifier 和类型、enabled、默认值）、runtime_properties（可设属性名、默认值、枚举）、dynamic（切枚举后的插口变化）、supports（几何类型支持）。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| idname | 是 | 节点 idname，如 GeometryNodeSetPosition |

## py
说明：在 Blender 内置 Python 里跑代码（能 import meshkit / numpy / scipy / trimesh / pyvista；bpy 不可用，跑 Blender 内代码用 blender_run）。<br>mode=run（默认）：跑任意 Python。<br>mode=domain（域测试）：填 blend_path / object_name / group / attribute_name，在 expr 里写 compute(attrs)，工具会导出 blend 里该命名属性的域数据，跑你的公式，再按 atol/rtol 逐元素对账（处理 float32 与 float64 的精度差）。再给 node + socket_name 时，把算好的结果接回该节点的输入口（载体 + 采样索引）并保存 .blend。<br>⚠ 写回的四个坑（不看会白跑）：<br>1) 写回是一次性快照：值进载体点云后就冻住了，之后改任何上游参数（Rings/Radius/NoiseScale 等）都不会更新，必须重跑。判断是否过期：载体元素数 == 目标节点的域元素数。<br>2) 域必须对齐：导出的是「存储属性节点所在位置」的域；若中间有 删除/合并/实例化，目标节点的域元素数会变。元素数不一致时写回会越界（采样索引 clamp=False → 返回 0），几何会错但报错不一定明显。要在 compute 里先模拟 Blender 的属性裁剪，例如 uv[\~sel]。<br>3) 对账只管同形状：compute 输出的不是原属性时（如 UV → selection），n_bad 必然非 0，这是预期，此时改用「写回 + 导出几何逐点对比」判断，不要看 n_bad。<br>4) 公式里的参数取 modifier 上的实际值（obj.modifiers[名]["Socket_i"]），不是节点组 interface 的 default，两者经常不同。<br>另：写回沿用导出属性的 data_type，接 bool/int 口时靠 Blender 隐式转换（vector→bool 取 x 分量），目标值要放在 x 上。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 否 | run=跑任意 Python（默认）；domain=域测试：导出属性并与 compute(attrs) 的结果逐元素对账 |
| expr | 是 | run：要执行的 Python 代码；domain：定义 compute(attrs)，attrs 是 {"属性名": 值数组}（标量 list 或 vec 的 list[list]），返回同形状数组或 {属性名: 数组} |
| blend_path | 否 | domain 必填：.blend 文件路径 |
| object_name | 否 | domain 必填：物体名 |
| group | 否 | domain 必填：物体上的几何节点修改器名 |
| attribute_name | 否 | domain 必填：要测的属性名，即存储属性节点输入框里填的名字。导出的是「该存储节点所在位置」的域元素；若下游有删除/合并/实例化，元素数会改变 |
| node | 否 | 写回可选：接到哪个节点（节点 name）；和 socket_name 必须成对出现 |
| socket_name | 否 | 写回可选：该节点哪个输入 socket（identifier 或名字）；给了就写回并保存 .blend。写回前先确认：载体元素数 == 该输入所在域的元件数，否则会越界取 0 |
| atol | 否 | domain 绝对容差（默认 1e-7） |
| rtol | 否 | domain 相对容差（默认 1e-5） |

## wf_plan
说明：项目建档：输入项目名，创建空工作档 <project>.blend 并落盘 workflow_state.json（记 project / blend / flowId）。<br>之后的构建与执行都固定读写这个工作档，不用再传路径。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| project | 是 | 项目名。会作为工作档文件名 <项目名>.blend，所以别带 \ / : * ? " < > \| 这些 Windows 文件名非法字符，用短代号如 AI_Shard_Main |
