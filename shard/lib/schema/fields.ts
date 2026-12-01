/**
 * 全部工具的参数字段总表 —— 唯一的集中改动处。
 *
 * 规则：
 *  - 按工具依次列出，不合并、不抽概念；每个工具的字段名、类型、必填、说明
 *    与重构前逐字一致。
 *  - 扩展文件只引用这里，例如 parameters: TOOL_PARAMS.blender_build。
 *  - 改完跑 node scripts/dev/schema-extract.mjs --check 校验没有漂移。
 *
 * 字段类型对应 JSON Schema：string/integer/number/boolean/array/object；
 * anyOf+const 表示枚举字面量；未列进 required 的字段即可选。
 */
export const TOOL_PARAMS = {
  blender_run: {"type":"object","properties":{"expr":{"type":"string","description":"Python 代码，支持多行/中文。例：import bpy; print(bpy.data.node_groups.keys())"}},"required":["expr"]},
  blender_build: {
    type: "object",
    properties: {
      mode: {"anyOf":[{"const":"add"},{"const":"del"},{"const":"link"},{"const":"unlink"},{"const":"set"},{"const":"interface"},{"const":"add_item"},{"const":"bind"}],"description":"本次要做的操作。add=建节点 / del=删节点 / link=连线 / unlink=断线 / set=设值或改属性 / interface=建组边界接口 / add_item=给 zone 加携带项 / bind=把物体挂到几何节点组"},
      add_node: {"type":"array","items":{"type":"string"},"description":"mode=add：要建的节点 idname"},
      del_node: {"type":"array","items":{"type":"string"},"description":"mode=del：要删的节点 name 或唯一 idname"},
      link_node: {"type":"array","items":{"type":"object","properties":{"from_node":{"type":"string","description":"起点节点 name"},"from_socket":{"type":"string","description":"起点节点的输出接口名"},"to_node":{"type":"string","description":"终点节点 name"},"to_socket":{"type":"string","description":"终点节点的输入接口名"}},"required":["from_node","from_socket","to_node","to_socket"]},"description":"mode=link：要连的线，四个字段都填。"},
      unlink_node: {"type":"array","items":{"type":"object","properties":{"from_node":{"type":"string","description":"断整根线时填：起点节点 name"},"from_socket":{"type":"string","description":"断整根线时填：起点输出接口名"},"to_node":{"type":"string","description":"终点节点 name（只断一个输入时也填这个）"},"to_socket":{"type":"string","description":"终点输入接口名"}},"required":["to_node","to_socket"]},"description":"mode=unlink：要断的线。四个字段都填 = 断这一根线；只填 to_node + to_socket = 断该输入上的线。"},
      set_node: {"type":"array","items":{"type":"object","properties":{"node":{"type":"string","description":"节点 name（也可填 Group Input / Group Output）"},"socket":{"type":"string","description":"设接口默认值时填：接口名（name 或 identifier），与 prop 二选一。同名接口重名时必须写 identifier。node 是 Group Input / Group Output 时，这里写组接口名，改的是组接口默认值。"},"prop":{"type":"string","description":"改节点【自身的属性】，等价于 setattr(node, prop, value)，与 socket 二选一。\n功能属性：operation / data_type / mode / count_mode / use_clamp（枚举写大写 id，如 WRAP / OFFSET / TOTAL）；integer（Integer 节点的值就存在这个属性上，不是 socket）。\n通用属性：name（给节点改名）、label、mute（mute=true 会真把该节点旁路）、location / width / color / parent（这些只动编辑器、不影响几何）。\n可用范围 = 该节点 bl_rna.properties 里所有非只读属性（node_full 的 runtime_properties 只列功能属性，不含 name / mute / location 这类）。\n值类型按属性给：数字 / 布尔 / 数组 / 字符串，类型不符会被 Blender 拒掉。"},"value":{"description":"要设的值：数字 / 布尔 / 数组 / 字符串，按该接口或属性的类型给"}},"required":["node","value"]},"description":"mode=set：改一个值，每条一个对象。socket 与 prop 二选一（都填 / 都不填都报错）：socket = 接口默认值（含组边界接口）；prop = 节点自身属性（见 prop 说明）。"},
      interface_node: {"type":"array","items":{"type":"object","properties":{"direction":{"type":"string","description":"input 或 output"},"name":{"type":"string","description":"接口名"},"socket_type":{"type":"string","description":"接口类型名，大小写不限"}},"required":["direction","name","socket_type"]},"description":"mode=interface：建组边界接口，每条一个对象。"},
      add_item_node: {"type":"array","items":{"type":"object","properties":{"zone":{"type":"string","description":"zone 输出节点的 name"},"socket_type":{"type":"string","description":"类型名：Float / Vector / Geometry"},"item_name":{"type":"string","description":"状态名（携带项的名字）"}},"required":["zone","socket_type","item_name"]},"description":"mode=add_item：给 zone 输出节点加携带项，每条一个对象。"},
      bind_node: {"type":"array","items":{"type":"string"},"description":"mode=bind：要挂到 group 上的物体 name 数组，如 [\"Cube\"]。"}
    },
    required: ["mode"]
  },
  blender_data: {
    type: "object",
    properties: {
      mode: {"anyOf":[{"const":"geometry"},{"const":"numeric"}],"description":"geometry=看几何变化；numeric=只读数值"},
      output_node: {"type":"string","description":"mode=geometry：带几何输出的节点 name"},
      node: {"type":"array","items":{"type":"object","properties":{"node":{"type":"string","description":"节点 name"},"socket":{"type":"string","description":"插座名或 identifier（插座重名的节点必须用 identifier）"}},"required":["node","socket"]},"description":"mode=numeric：要读数的插座，每个插座一个对象。"},
      to: {"type":"integer","description":"结束帧（整数）。与 from 组成采集区间，最多 15 帧；不填则只采集单帧。"},
      from: {"type":"integer","description":"起始帧（整数，不填=1）。只测单帧时 from 和 to 填同一个数。"},
      set: {"type":"array","items":{"type":"object","properties":{"node":{"type":"string","description":"节点 name"},"prop":{"type":"string","description":"接口名或属性名。设值时填接口 identifier；同名接口重名的节点必须用 identifier"},"value":{"description":"要设的值：数字 / 布尔 / 数组 / 字符串，按该接口或属性的类型给"}},"required":["node","prop","value"]},"description":"改值轮：先设这些值再烘一次，和原值那轮对比。仅 geometry 模式生效。"},
      out_dir: {"type":"string","description":"烘焙输出根目录；省略用默认（工作区 bd_run_<时间戳>）"}
    }
  },
  blender_fit: {
    type: "object",
    properties: {
      output_node: {"type":"string","description":"导出几何的节点 name（也是 inputs 的默认节点）"},
      target: {"type":"string","description":"参考模型/网格文件路径（.ply / .obj / .glb），也可以是 bpy export 导出的 PLY；给了 target 就忽略 script/script_stage/params"},
      script: {"type":"string","description":"没有 target 时用：生成参考数据的 .py（分段脚本协议：STAGES + build(**params, stage=None)）"},
      script_stage: {"type":"string","description":"脚本 STAGES 里的段名，如 seeds / cells / parts；不填 = 最后一段"},
      params: {"description":"脚本 SCHEMA 参数的具体值，如 {\"n\":24,\"eps\":0.003}；不填 = 用 SCHEMA 默认值"},
      inputs: {"type":"array","items":{"type":"object","properties":{"node":{"type":"string","description":"参数所在节点 name；不填 = output_name 指定的节点"},"socket":{"type":"string","description":"节点输入口的 identifier 或唯一 name（须是未连线的数字类插口）"},"min":{"type":"number","description":"数值下限（和 max 一起给）"},"max":{"type":"number","description":"数值上限"},"step":{"type":"number","description":"步长（可选）"},"log":{"type":"boolean","description":"对数采样（可选）"},"choices":{"type":"array","items":{},"description":"枚举候选（可选）"},"components":{"description":"复合类型按分量覆盖：{\"x\":{\"min\":0,\"max\":1}}（可选）"}},"required":["socket"]},"description":"要搜索的节点输入口，如 [{\"node\":\"Noise Texture\",\"socket\":\"Scale\",\"min\":0.1,\"max\":3.0}]"},
      fixed: {"type":"array","items":{"type":"object","properties":{"node":{"type":"string","description":"参数所在节点 name；不填 = output_name 指定的节点"},"socket":{"type":"string","description":"要定死的节点输入口 identifier 或唯一 name（须是未连线的数字类插口）"},"value":{"description":"固定值：数字 / 布尔 / 数组，按该 socket 的类型给"}},"required":["socket","value"]},"description":"不搜索、每轮写死的输入，如 [{\"node\":\"Noise\",\"socket\":\"Scale\",\"value\":2.0}]；socket 必须未连线，不能和 inputs 重叠"},
      min_diff: {"type":"number","description":"只列出偏差大于这个百分比的字段（默认 5，单位 %）"}
    },
    required: ["output_node"]
  },
  blender_math: {
    type: "object",
    properties: {"mode":{"anyOf":[{"const":"eval"},{"const":"build"}],"description":"eval=先算数值验证公式；build=编译并进 Blender 建出节点组"},"type":{"anyOf":[{"const":"math"},{"const":"vector_math"}],"description":"表达式类型：math=标量（默认）；vector_math=矢量"},"math_expr":{"type":"string","description":"数学表达式，自然写法如 sin(x) * 2 + y、dot(a, b) + length(c)。eval 和 build 都要填（两次调用之间无状态，build 必须把同一个表达式再填一次）。"},"inputs":{"type":"array","items":{},"description":"输入值数组，如 [{\"x\": 0.5, \"y\": 1.0}]。eval 必填（用真实数值试算）；build 不用填。"},"socket_type":{"type":"array","items":{"type":"object","properties":{"name":{"type":"string","description":"变量名，如 x"},"type":{"type":"string","enum":["float","vector"],"description":"float=标量；vector=矢量"}},"required":["name","type"]},"description":"mode=build 必填：显式指定每个变量的类型，如 [{\"name\":\"x\",\"type\":\"float\"},{\"name\":\"v\",\"type\":\"vector\"}]。写了 vector 的变量会建成矢量接口。eval 不用填（类型由 inputs 的真实值推断）。"},"node_name":{"type":"string","description":"mode=build 必填（eval 不用填）：主组里那个数学节点的 name，自己起个短代号，压到 20 个字符以内。实际名以返回值为准。"}},
    required: ["mode","math_expr"]
  },
  blender_screen: {"type":"object","properties":{"detail":{"anyOf":[{"const":"overview"},{"const":"detail"}],"description":"overview=只看节点清单；detail=看指定节点的接口和连线（默认，需给 nodes）"},"node":{"type":"array","items":{"type":"string"},"description":"detail 模式必填：节点 name 或 idname 数组，同 idname 多个时用 name 区分"}}},
  bpy: {"type":"object","properties":{"mode":{"anyOf":[{"const":"from_blend"},{"const":"export"}],"description":"from_blend=导出指定节点的几何并算 meshkit 全部字段；export=导出 PLY"},"output_node":{"type":"string","description":"mode=from_blend / export：从哪个节点的输出取几何"},"summary":{"anyOf":[{"const":"mesh"},{"const":"pointcloud"}],"description":"mode=from_blend 必填：要 mesh 或 pointcloud"},"frame":{"type":"integer","description":"取第几帧（可选）"},"script":{"type":"string","description":"对比验收：程序化网格脚本 .py（SCHEMA + STAGES + build）；给了它就必须同时填 script_stage、output_node 和 summary"},"script_stage":{"type":"string","description":"对比验收必填：脚本 STAGES 里的段名，如 seeds / cells / parts"},"params":{"description":"脚本参数覆盖（可选），如 {\"n\": 24, \"t\": 1.0}"}},"required":["mode"]},
  covtrace_run: {"type":"object","properties":{"node":{"type":"string","description":"要探测的节点（ idname ）"},"output_name":{"type":"string","description":"输出目录名。不填则从 node 推导（纯中文会变成 cov_<hash8>）"},"force":{"type":"boolean","description":"同参数已跑过时覆盖（默认 false，会报错）"},"keep_all":{"type":"boolean","description":"coverage.json 不过滤路径（默认只留 source/ + intern/）"},"keep_cache":{"type":"integer","description":"每个节点保留最近 N 个 cache，0=不清理（默认 5）"}},"required":["node"]},
  mesh_view: {"type":"object","properties":{"script":{"type":"string","description":"要预览的 .py 路径"}},"required":["script"]},
  node_find: {"type":"object","properties":{"keyword":{"type":"string","description":"英文搜索词，如 rounding / set position / color"}},"required":["keyword"]},
  node_full: {"type":"object","properties":{"idname":{"type":"string","description":"节点 idname，如 GeometryNodeSetPosition"}},"required":["idname"]},
  py: {"type":"object","properties":{"expr":{"type":"string","description":"定义 compute(attrs)，attrs 是 {\"属性名\": 值数组}（标量 list 或 vec 的 list[list]），返回同形状数组或 {属性名: 数组}"},"attribute_name":{"type":"string","description":"domain 必填：要测的属性名，即存储属性节点输入框里填的名字。导出的是「该存储节点所在位置」的域元素；若下游有删除/合并/实例化，元素数会改变"},"node":{"type":"string","description":"写回可选：接到哪个节点（节点 name）；和 socket_name 必须成对出现"},"socket_name":{"type":"string","description":"写回可选：该节点哪个输入 socket（identifier 或名字）；给了就写回并保存 .blend。写回前先确认：载体元素数 == 该输入所在域的元件数，否则会越界取 0"}},"required":["expr","attribute_name"]},
  wf_plan: {"type":"object","properties":{"project":{"type":"string","description":"项目名。会作为工作档文件名 <项目名>.blend，所以别带 \\ / : * ? \" < > | 这些 Windows 文件名非法字符，用短代号如 AI_Shard_Main"},"group":{"type":"string","description":"可选：同时创建（已存在则复用）这个名字的几何节点组，并记为当前组，写进 workflow_state.json。之后不传 group 的工具默认用它。"},"object_name":{"type":"string","description":"可选：要创建的物体名，写进 workflow_state.json 记为当前物体，之后不传 object_name 的工具默认用它。"},"code":{"type":"string","description":"可选：用 bpy 代码创建几何体的脚本，配合 object_name 使用。跑完会校验该物体存在，名字对不上直接报错。"}},"required":["project"]}
};

/** 工具级说明（工具名 -> 说明），由 schema-md 同步。 */
export const TOOL_DESCRIPTIONS = {
  blender_run: "把一段 Python 代码（expr）送进 Blender 后台执行。\n自动读 workflow_state.json 里的工作档（Pi Flow 内查当前 flow，终端模式查工作区），跑完存回它（不用传 read/save）。",
  blender_build: "作用在 workflow_state.json 记录的当前组上。\n引用规则：节点一律用 name；同 idname 多个节点也用 name 区分\nbind 只挂已有节点组：物体名或组名写错不会新建，直接报错列出工程中可用的名字。",
  blender_data: "数据探针：改值 → 双轮烘焙 → room.diff。\n两种模式：geometry 给一个带几何输出的节点 name（脚本抓它上游闭包、烘出该几何输出、比改值前后）；numeric 给一串节点插座，只读这些 socket 的数值。",
  blender_fit: "黑盒参数拟合：给一份参考模型，让生成结果的网格字段接近它。\n单次运行，不继承旧 study；目标/场景/搜索空间都没变时，会用上次的最优参数热启动。\n只能写「当前启用、未连线」的输入 socket。\n（几何/字符串/菜单/材质等）会被拒绝。\n角度类插口（subtype=ANGLE）对外一律用「度」。\n单轮求值失败只计数并在报告里给出原因。\n返回只给结论、偏差最大的字段和报告/产物路径，完整 trial 在报告 JSON 里。\nblend / 物体 / 组都不用传。",
  blender_math: "把数学表达式编译成 Blender 数学节点组。\n用法：先 mode=eval 试算确认公式，再 mode=build 建出来。\nbuild 必须用 socket_type 显式给出每个变量的类型（eval 时不用填）。\n变量只在封装子组里建输入接口、结果只连子组输出，顺序按变量在表达式里出现的先后（length(hi - lo) * precision → hi, lo, precision）。\n数学节点封装在一个子组里，会在当前工程中创建节点组，输入/输出用 blender_build 连。",
  blender_screen: "只读查节点树。\nnode 里每条是 name（Blender 唯一名）或 idname ；同 idname 多个时用 name 区分。",
  bpy: "Blender 几何探针：按「当前物体 + 当前修改器 + 节点」取网格/点云摘要或导出网格。export：可直接喂给 blender_fit 的 target。\n对比验收：额外给 script 时对比 blend 节点输出与程序化脚本的指定段，逐字段给差异；",
  covtrace_run: "调用边差分：得到「这个节点的大致内部函数」。\n必填：node；blend / 物体 / 组都从 workflow_state.json 读（先 wf_plan 建档），不用传。\n触发一次求值后直接退出，不保存工程，跑完只回 diff.json 的绝对路径。",
  mesh_view: "打开网格脚本的交互预览窗口（pyvista 滑块面板）：自动按 SCHEMA 生成控件，拖参数全量重跑 build。\n脚本要求：模块级 SCHEMA + STAGES，入口 build(**params, stage=None)；参数初值用 SCHEMA 的 default。",
  node_find: "拿英文词(功能/名字)，找出对应的节点 idname。不知道节点确切 idname 时用",
  node_full: "拿节点的 idname，直接返回它的预生成精简 JSON。\nstdout 就是完整数据。重点看：\nruntime_sockets（插口 identifier 和类型、enabled、默认值）、runtime_properties（可设属性名、默认值、枚举）、dynamic（切枚举后的插口变化）、supports（几何类型支持）。",
  py: "域测试：blend / 物体 / 组从 workflow_state.json 读，填 attribute_name，在 expr 里写 compute(attrs)。\n工具会导出 blend 里该命名属性的域数据，跑你的公式，再按内置容差逐元素对账（容差固定，不暴露给调用方调整，处理 float32 与 float64 的精度差）。再给 node + socket_name 时，把算好的结果接回该节点的输入口（载体 + 采样索引）并保存 .blend。",
  wf_plan: "初始化工作区",
};
