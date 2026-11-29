"""export_attributes.py — 在 Blender 里导出几何节点「存储已命名属性」的数据（JSON）

只导出 GeometryNodeStoreNamedAttribute 写进去的属性值，不带坐标、不带网格。

用法（Blender 无头模式）：
    # blend 已由 -b 打开
    blender -b <场景.blend> --python export_attributes.py -- <物体名> <节点组名> <输出.json>
    # 或把 blend 也写进参数（脚本自己 open）
    blender -b --python export_attributes.py -- <场景.blend> <物体名> <节点组名> <输出.json>

输出结构：
    {
      "blend": "...",
      "object": "HexGround",
      "node_group": "HexTerrain",
      "attribute_count": 2,
      "attributes": [
        {"node": "存储已命名属性", "name": "height", "domain": "FACE",
         "data_type": "FLOAT", "value_shape": "scalar",
         "element_count": 2, "values": [0.438342929, 0.629377902]},
        {"node": "存储已命名属性.001", "name": "UV", "domain": "POINT",
         "data_type": "FLOAT_VECTOR", "value_shape": "vec3",
         "element_count": 9, "values": [[0.0, 0.0, 0.0], ...]}
      ]
    }

要点：
- 每个 Store 节点都会临时接到「组输出」上求值，读完再恢复原连线，
  这样拿到的是「存下去那一刻」的属性（域不会被下游节点转换）。
- 同名属性被多个节点写过时，按节点分别记录，用 node 字段区分。
"""

import json
import os
import sys

import bpy

STORE = "GeometryNodeStoreNamedAttribute"
OUTPUT = "NodeGroupOutput"

# attr.data[i] 上可能出现的值属性（按优先级）
_VALUE_KEYS = ("value", "vector", "color", "quaternion", "matrix")


def _fail(msg: str) -> None:
    print("错误: " + msg)
    sys.exit(1)


def _pick_args(argv):
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    if len(args) == 3:
        return "", args[0], args[1], args[2]
    if len(args) == 4:
        return args[0], args[1], args[2], args[3]
    _fail(
        "用法: blender -b <场景.blend> --python export_attributes.py -- "
        "<物体名> <节点组名> <输出.json>\n"
        "  或: blender -b --python export_attributes.py -- "
        "<场景.blend> <物体名> <节点组名> <输出.json>"
    )


def _round(value):
    """float 统一收到 9 位，避免 JSON 里塞一堆浮点噪声。"""
    if isinstance(value, float):
        return round(value, 9)
    return value


def _item_value(item):
    """从一个属性数据元素上取值；标量返回 number，向量/矩阵返回 list。"""
    for key in _VALUE_KEYS:
        try:
            value = getattr(item, key)
        except AttributeError:
            continue
        # mathutils.Vector / Matrix / Color 都不是 list/tuple，按可迭代处理
        if hasattr(value, "__len__") and not isinstance(value, str):
            out = []
            for x in value:
                if hasattr(x, "__len__") and not isinstance(x, str):
                    out.append([_round(float(y)) for y in x])
                else:
                    out.append(_round(float(x)))
            return out
        if isinstance(value, float):
            return round(value, 9)
        if isinstance(value, int):
            return int(value)
        return value
    # BOOLEAN / STRING 等
    for key in ("boolean", "string"):
        if hasattr(item, key):
            return getattr(item, key)
    return None


def _shape_of(data_type: str, sample) -> str:
    if isinstance(sample, list):
        return {
            "FLOAT_VECTOR": "vec3",
            "FLOAT2": "vec2",
            "FLOAT_COLOR": "rgba",
            "BYTE_COLOR": "rgba",
            "QUATERNION": "quat",
            "FLOAT4X4": "mat4",
        }.get(data_type, "list%d" % len(sample))
    return "scalar"


def _evaluate_from(obj, node_group, node):
    """把 node 的几何输出临时接到组输出，求值后返回 mesh 副本的数据块。"""
    gout = next((n for n in node_group.nodes if n.bl_idname == OUTPUT), None)
    if gout is None:
        _fail("节点组 %r 里没有「组输出」节点" % node_group.name)
    socket = gout.inputs.get("Geometry") or next(
        (s for s in gout.inputs if s.type == "GEOMETRY"), None
    )
    if socket is None:
        _fail("节点组 %r 的组输出没有几何输入" % node_group.name)

    saved = [link.from_socket for link in node_group.links if link.to_socket == socket]
    try:
        for link in list(node_group.links):
            if link.to_socket == socket:
                node_group.links.remove(link)
        node_group.links.new(node.outputs["Geometry"], socket)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        depsgraph.update()
        return obj.evaluated_get(depsgraph).data
    finally:
        for link in list(node_group.links):
            if link.to_socket == socket:
                node_group.links.remove(link)
        for from_socket in saved:
            node_group.links.new(from_socket, socket)


def export(bpy_obj_name: str, node_group_name: str, out_path: str) -> dict:
    obj = bpy.data.objects.get(bpy_obj_name)
    if obj is None:
        names = ", ".join(sorted(o.name for o in bpy.data.objects))
        _fail("找不到物体 %r。可用: %s" % (bpy_obj_name, names))

    group = bpy.data.node_groups.get(node_group_name)
    if group is None:
        names = ", ".join(sorted(g.name for g in bpy.data.node_groups))
        _fail("找不到节点组 %r。可用: %s" % (node_group_name, names))

    # 组必须挂在该物体的几何节点修改器上才能求值
    modifiers = [
        m for m in obj.modifiers
        if m.type == "NODES" and m.node_group and m.node_group.name == node_group_name
    ]
    if not modifiers:
        avail = ", ".join(
            "%s(%s)" % (m.name, m.node_group.name if m.node_group else "-")
            for m in obj.modifiers if m.type == "NODES"
        ) or "(该物体没有几何节点修改器)"
        _fail("物体 %r 上没有使用节点组 %r 的几何节点修改器。可用: %s"
              % (bpy_obj_name, node_group_name, avail))

    store_nodes = [n for n in group.nodes if n.bl_idname == STORE]
    if not store_nodes:
        _fail("节点组 %r 里没有「存储已命名属性」节点" % node_group_name)

    records = []
    for node in store_nodes:
        attr_name = str(node.inputs["Name"].default_value).strip()
        if not attr_name:
            print("跳过 %r：属性名为空" % node.name)
            continue

        mesh = _evaluate_from(obj, group, node)
        attr = mesh.attributes.get(attr_name)
        if attr is None:
            print("跳过 %r：求值结果里没有属性 %r" % (node.name, attr_name))
            continue

        values = [_item_value(item) for item in attr.data]
        shape = _shape_of(attr.data_type, values[0] if values else None)
        records.append({
            "node": node.name,
            "name": attr_name,
            "domain": attr.domain,
            "data_type": attr.data_type,
            "value_shape": shape,
            "element_count": len(values),
            "values": values,
        })
        print("导出 %-20s name=%-12s domain=%-6s type=%-14s count=%d"
              % (node.name, attr_name, attr.domain, attr.data_type, len(values)))

    payload = {
        "blend": bpy.data.filepath,
        "object": bpy_obj_name,
        "node_group": node_group_name,
        "attribute_count": len(records),
        "attributes": records,
    }

    parent = os.path.dirname(os.path.abspath(out_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)

    print("RESULT " + json.dumps(
        {"ok": True, "out_path": os.path.abspath(out_path),
         "attribute_count": len(records),
         "names": [r["name"] for r in records]},
        ensure_ascii=False,
    ))
    return payload


def main() -> None:
    blend, obj_name, group_name, out_path = _pick_args(sys.argv)
    if blend:
        if not os.path.isfile(blend):
            _fail("找不到 .blend 文件: %s" % blend)
        bpy.ops.wm.open_mainfile(filepath=blend)
    export(obj_name, group_name, out_path)


if __name__ == "__main__":
    main()
