# 工具参数表

> 手改本文件后运行 `node scripts/dev/schema-md.mjs --sync` 写回 fields.ts。
> 表格行的顺序必须与 fields.ts 一致，不要增删行；增删字段请直接改代码。
> 必填列只写「是」或「否」；单元格里的 `<br>` 表示换行；`a.b` 表示嵌套在 `a` 里的子字段。

## blender_run
说明：把一段 Python 代码（expr）送进 Blender 后台执行。<br>自动读 workflow_state.json 里的工作档（Pi Flow 内查当前 flow，终端模式查工作区），跑完存回它（不用传 read/save）。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| expr | 是 | Python 代码，支持多行/中文。例：import bpy; print(bpy.data.node_groups.keys()) |

## blender_build
说明：作用在 workflow_state.json 记录的当前组上。<br>引用规则：节点一律用 name；同 idname 多个节点也用 name 区分<br>bind 只挂已有节点组：物体名或组名写错不会新建，直接报错列出工程中可用的名字。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 是 | 本次要做的操作。add=建节点 / del=删节点 / link=连线 / unlink=断线 / set=设值或改属性 / interface=建组边界接口 / bind=把物体挂到几何节点组 |
| add_node | 否 | mode=add：要建的节点 idname |
| del_node | 否 | mode=del：要删的节点 name 或唯一 idname |
| link_node | 否 | mode=link：要连的线，四个字段都填。 |
| link_node.from_node | 是 | 起点节点 name |
| link_node.from_socket | 是 | 起点节点的输出接口名 |
| link_node.to_node | 是 | 终点节点 name |
| link_node.to_socket | 是 | 终点节点的输入接口名 |
| unlink_node | 否 | mode=unlink：要断的线。四个字段都填 = 断这一根线；只填 to_node + to_socket = 断该输入上的线。 |
| unlink_node.from_node | 否 | 断整根线时填：起点节点 name |
| unlink_node.from_socket | 否 | 断整根线时填：起点输出接口名 |
| unlink_node.to_node | 是 | 终点节点 name（只断一个输入时也填这个） |
| unlink_node.to_socket | 是 | 终点输入接口名 |
| set_node | 否 | mode=set：改一个值，每条一个对象。socket 与 prop 二选一（都填 / 都不填都报错）：socket = 接口默认值（含组边界接口）；prop = 节点自身属性（见 prop 说明）。 |
| set_node.node | 是 | 节点 name（也可填 Group Input / Group Output） |
| set_node.socket | 否 | 设接口默认值时填：接口名（name 或 identifier），与 prop 二选一。同名接口重名时必须写 identifier。node 是 Group Input / Group Output 时，这里写组接口名，改的是组接口默认值。 |
| set_node.prop | 否 | 改节点自身属性（不是输入口），与 socket 二选一。常用：operation / data_type / mode / blend_type / noise_dimensions / name / mute。完整属性名和可选值用 node_full 查 runtime_properties（枚举照抄，如 RGBA / SMOOTH）；value 按属性类型给数字/布尔/字符串/数组。 |
| set_node.value | 是 | 要设的值：数字 / 布尔 / 数组 / 字符串，按该接口或属性的类型给 |
| interface_node | 否 | mode=interface：建组边界接口，每条一个对象。 |
| interface_node.direction | 是 | input 或 output |
| interface_node.name | 是 | 接口名 |
| interface_node.socket_type | 是 | 接口类型名，大小写不限 |
| bind_node | 否 | mode=bind：要挂到 group 上的物体 name 数组，如 ["Cube"]。 |

## blender_fit
说明：黑盒参数拟合：给一份参考模型，让生成结果的网格字段接近它。<br>单次运行，不继承旧 study；目标/场景/搜索空间都没变时，会用上次的最优参数热启动。<br>只能写「当前启用、未连线」的输入 socket。<br>（几何/字符串/菜单/材质等）会被拒绝。<br>角度类插口（subtype=ANGLE）对外一律用「度」。<br>单轮求值失败只计数并在报告里给出原因。<br>返回只给结论、偏差最大的字段和报告/产物路径，完整 trial 在报告 JSON 里。<br>blend / 物体 / 组都不用传。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| output_node | 是 | 导出几何的节点 name（也是 inputs 的默认节点） |
| target | 否 | 参考模型/网格文件路径（.ply / .obj / .glb），也可以是 bpy export 导出的 PLY；给了 target 就忽略 script/script_stage/params |
| script | 否 | 没有 target 时用：生成参考数据的 .py（分段脚本协议：STAGES + build(**params, stage=None)） |
| script_stage | 否 | 脚本 STAGES 里的段名，如 seeds / cells / parts；不填 = 最后一段 |
| params | 否 | 脚本 SCHEMA 参数的具体值，如 {"n":24,"eps":0.003}；不填 = 用 SCHEMA 默认值 |
| inputs | 否 | 要搜索的节点输入口，如 [{"node":"Noise Texture","socket":"Scale","min":0.1,"max":3.0}] |
| inputs.node | 否 | 参数所在节点 name；不填 = output_name 指定的节点 |
| inputs.socket | 是 | 节点输入口的 identifier 或唯一 name（须是未连线的数字类插口） |
| inputs.min | 否 | 数值下限（和 max 一起给） |
| inputs.max | 否 | 数值上限 |
| inputs.log | 否 | 对数采样（可选） |
| inputs.choices | 否 | 枚举候选（可选） |
| inputs.components | 否 | 复合类型按分量覆盖：{"x":{"min":0,"max":1}}（可选） |
| fixed | 否 | 不搜索、每轮写死的输入，如 [{"node":"Noise","socket":"Scale","value":2.0}]；socket 必须未连线，不能和 inputs 重叠 |
| fixed.node | 否 | 参数所在节点 name；不填 = output_name 指定的节点 |
| fixed.socket | 是 | 要定死的节点输入口 identifier 或唯一 name（须是未连线的数字类插口） |
| fixed.value | 是 | 固定值：数字 / 布尔 / 数组，按该 socket 的类型给 |
| min_diff | 否 | 只列出偏差大于这个百分比的字段（默认 5，单位 %） |

## blender_math
说明：把数学表达式编译成 Blender 数学节点组。<br>用法：先 mode=eval 试算确认公式，再 mode=build 建出来。<br>build 必须用 socket_type 显式给出每个变量的类型（eval 时不用填）。<br>变量只在封装子组里建输入接口、结果只连子组输出，顺序按变量在表达式里出现的先后（length(hi - lo) * precision → hi, lo, precision）。<br>数学节点封装在一个子组里，会在当前工程中创建节点组，输入/输出用 blender_build 连。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 是 | eval=先算数值验证公式；build=编译并进 Blender 建出节点组 |
| type | 否 | 表达式类型：math=标量（默认）；vector_math=矢量 |
| math_expr | 是 | 数学表达式，自然写法如 sin(x) * 2 + y、dot(a, b) + length(c)。eval 和 build 都要填（两次调用之间无状态，build 必须把同一个表达式再填一次）。 |
| inputs | 否 | 输入值数组，如 [{"x": 0.5, "y": 1.0}]。eval 必填（用真实数值试算）；build 不用填。 |
| socket_type | 否 | mode=build 必填：显式指定每个变量的类型，如 [{"name":"x","type":"float"},{"name":"v","type":"vector"}]。写了 vector 的变量会建成矢量接口。eval 不用填（类型由 inputs 的真实值推断）。 |
| socket_type.name | 是 | 变量名，如 x |
| socket_type.type | 是 | float=标量；vector=矢量 |
| node_name | 否 | mode=build 必填（eval 不用填）：主组里那个数学节点的 name，自己起个短代号，压到 20 个字符以内。实际名以返回值为准。 |

## blender_screen
说明：只读查节点树。<br>node 里每条是 name（Blender 唯一名）或 idname ；同 idname 多个时用 name 区分。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| detail | 否 | overview=只看节点清单；detail=看指定节点的接口和连线（默认，需给 nodes） |
| node | 否 | detail 模式必填：节点 name 或 idname 数组，同 idname 多个时用 name 区分 |

## bpy
说明：Blender 几何探针：按「当前物体 + 当前修改器 + 节点」取网格/点云摘要或导出网格。export：可直接喂给 blender_fit 的 target。<br>对比验收：额外给 script 时对比 blend 节点输出与程序化脚本的指定段，逐字段给差异；

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| mode | 是 | from_blend=导出指定节点的几何并算 meshkit 全部字段；export=导出 PLY |
| output_node | 否 | mode=from_blend / export：从哪个节点的输出取几何 |
| summary | 否 | mode=from_blend 必填：要 mesh 或 pointcloud |
| frame | 否 | 取第几帧（可选） |
| script | 否 | 对比验收：程序化网格脚本 .py（SCHEMA + STAGES + build）；给了它就必须同时填 script_stage、output_node 和 summary |
| script_stage | 否 | 对比验收必填：脚本 STAGES 里的段名，如 seeds / cells / parts |
| params | 否 | 脚本参数覆盖（可选），如 {"n": 24, "t": 1.0} |

## covtrace_run
说明：调用边差分：得到「这个节点的大致内部函数」。<br>必填：node；blend / 物体 / 组都从 workflow_state.json 读（先 wf_plan 建档），不用传。<br>触发一次求值后直接退出，不保存工程，跑完只回 diff.json 的绝对路径。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| node | 是 | 要探测的节点（ idname ） |
| output_name | 否 | 输出目录名。不填则从 node 推导（纯中文会变成 cov_<hash8>） |
| force | 否 | 同参数已跑过时覆盖（默认 false，会报错） |
| keep_all | 否 | coverage.json 不过滤路径（默认只留 source/ + intern/） |
| keep_cache | 否 | 每个节点保留最近 N 个 cache，0=不清理（默认 5） |

## mesh_view
说明：打开网格脚本的交互预览窗口（pyvista 滑块面板）：自动按 SCHEMA 生成控件，拖参数全量重跑 build。<br>脚本要求：模块级 SCHEMA + STAGES，入口 build(**params, stage=None)；参数初值用 SCHEMA 的 default。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| script | 是 | 要预览的 .py 路径 |

## node_find
说明：拿英文词(功能/名字)，找出对应的节点 idname。不知道节点确切 idname 时用

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| keyword | 是 | 英文搜索词，如 rounding / set position / color |

## node_full
说明：拿节点的 idname，直接返回它的预生成精简 JSON。<br>stdout 就是完整数据。重点看：<br>runtime_sockets（插口 identifier 和类型、enabled、默认值）、runtime_properties（可设属性名、默认值、枚举；改属性前先查这里）、dynamic（切枚举后的插口变化）、supports（几何类型支持）。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| idname | 是 | 节点 idname，如 GeometryNodeSetPosition |

## py
说明：域测试：blend / 物体 / 组从 workflow_state.json 读，填 attribute_name，在 expr 里写 compute(attrs)。<br>工具会导出 blend 里该命名属性的域数据，跑你的公式，再按内置容差逐元素对账（容差固定，不暴露给调用方调整，处理 float32 与 float64 的精度差）。再给 node + socket_name 时，把算好的结果接回该节点的输入口（载体 + 采样索引）并保存 .blend。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| expr | 是 | 定义 compute(attrs)，attrs 是 {"属性名": 值数组}（标量 list 或 vec 的 list[list]），返回同形状数组或 {属性名: 数组} |
| attribute_name | 是 | domain 必填：要测的属性名，即存储属性节点输入框里填的名字。导出的是「该存储节点所在位置」的域元素；若下游有删除/合并/实例化，元素数会改变 |
| node | 否 | 写回可选：接到哪个节点（节点 name）；和 socket_name 必须成对出现 |
| socket_name | 否 | 写回可选：该节点哪个输入 socket（identifier 或名字）；给了就写回并保存 .blend。写回前先确认：载体元素数 == 该输入所在域的元件数，否则会越界取 0 |

## wf_plan
说明：初始化工作区

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| project | 是 | 项目名。会作为工作档文件名 <项目名>.blend，所以别带 \ / : * ? " < > \| 这些 Windows 文件名非法字符，用短代号如 AI_Shard_Main |
| group | 否 | 可选：同时创建（已存在则复用）这个名字的几何节点组，并记为当前组，写进 workflow_state.json。之后不传 group 的工具默认用它。 |
| object_name | 否 | 可选：要创建的物体名，写进 workflow_state.json 记为当前物体，之后不传 object_name 的工具默认用它。 |
| code | 否 | 可选：用 bpy 代码创建几何体的脚本，配合 object_name 使用。跑完会校验该物体存在，名字对不上直接报错。 |
