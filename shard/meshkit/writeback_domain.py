# -*- coding: utf-8 -*-
"""writeback_domain.py —— 把外部算好的域数据接进几何节点求值（不保存 .blend）

做法：建一个隐藏的载体对象（点云网格），每个点存一个值；在目标节点组里插
「对象信息 → 采样索引」，Index 用当前元素的索引，输出接到指定的输入口；求值一次
拿到变化后的几何统计后直接退出。载体和临时节点只在内存里，不落盘。

用法（Blender 无头模式）：
    blender -b --python writeback_domain.py -- <blend> <物体> <修改器> \
        <目标节点> <目标输入identifier或名字> <属性名> <domain> <data_type> <values.json>
"""

import json
import os
import sys

import bpy

# data_type -> 载体属性类型 / 采样节点的 data_type
_SUPPORTED = {
    "FLOAT": "FLOAT",
    "INT": "INT",
    "BOOLEAN": "BOOLEAN",
    "FLOAT_VECTOR": "FLOAT_VECTOR",
    "FLOAT_COLOR": "FLOAT_COLOR",
    "BYTE_COLOR": "FLOAT_COLOR",
}


def _fail(msg: str) -> None:
    print("错误: " + msg)
    sys.exit(1)


def _pick_args(argv):
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    if len(args) != 9:
        _fail(
            "用法: blender -b --python writeback_domain.py -- <blend> <物体> <修改器> "
            "<目标节点> <目标输入> <属性名> <domain> <data_type> <values.json>"
        )
    return args


def _flatten(values, numeric):
    flat = []
    for value in values:
        items = value if isinstance(value, (list, tuple)) else [value]
        for item in items:
            if numeric == int:
                flat.append(int(item))
            else:
                flat.append(float(item))
    return flat


def _make_carrier(name: str, attr_name: str, data_type: str, values: list):
    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)

    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(values))
    mesh.vertices.foreach_set("co", [0.0] * (3 * len(values)))
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.hide_render = True
    obj.hide_set(True)

    attr = mesh.attributes.new(attr_name, data_type, "POINT")
    numeric = int if data_type in ("INT", "BOOLEAN") else float
    flat = _flatten(values, numeric)
    if data_type == "FLOAT_VECTOR":
        attr.data.foreach_set("vector", flat)
    elif data_type == "FLOAT_COLOR":
        attr.data.foreach_set("color", flat)
    else:
        attr.data.foreach_set("value", flat)
    mesh.update()
    return obj


def _find_socket(node, wanted: str):
    for sock in node.inputs:
        if sock.identifier == wanted or sock.name == wanted:
            return sock
    return None


def _geometry_counts(obj):
    """求值后的网格顶点/面数；点云返回点数。"""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    depsgraph.update()
    evaluated = obj.evaluated_get(depsgraph)
    if evaluated.type == "MESH":
        mesh = evaluated.to_mesh()
        try:
            return {"vertices": len(mesh.vertices), "faces": len(mesh.polygons)}
        finally:
            evaluated.to_mesh_clear()
    return {"vertices": len(evaluated.data.vertices), "faces": None}


def writeback(blend, obj_name, modifier_name, target_node, target_input,
              attr_name, domain, data_type, values_path):
    if not os.path.isfile(blend):
        _fail("找不到 .blend 文件: %s" % blend)
    bpy.ops.wm.open_mainfile(filepath=blend)

    obj = bpy.data.objects.get(obj_name)
    if obj is None:
        names = ", ".join(sorted(bpy.data.objects.keys()))
        _fail("找不到物体 %r。可用: %s" % (obj_name, names))

    mod = obj.modifiers.get(modifier_name)
    if mod is None:
        avail = ", ".join("%s(%s)" % (m.name, m.type) for m in obj.modifiers) or "(无修改器)"
        _fail("物体 %r 上没有名为 %r 的修改器。可用: %s" % (obj_name, modifier_name, avail))
    if mod.type not in ("NODES", "NODE_GROUP") or mod.node_group is None:
        _fail("修改器 %r 不是几何节点修改器，或没有指定节点组" % modifier_name)
    group = mod.node_group

    target = group.nodes.get(target_node)
    if target is None:
        names = ", ".join(sorted(n.name for n in group.nodes))
        _fail("节点组 %r 里找不到节点 %r。可用节点: %s" % (group.name, target_node, names))

    sock = _find_socket(target, target_input)
    if sock is None:
        avail = ", ".join("%s(%s)" % (s.name, s.identifier) for s in target.inputs)
        _fail("节点 %r 上没有输入 %r。可用输入: %s" % (target_node, target_input, avail))
    if sock.type not in ("VALUE", "VECTOR", "INT", "BOOLEAN", "RGBA"):
        _fail("输入 %r 的类型是 %s，不能接数值数据；请选一个 field 输入"
              % (target_input, sock.type))

    if data_type not in _SUPPORTED:
        _fail("不支持的 data_type: %r（可用: %s）"
              % (data_type, ", ".join(sorted(_SUPPORTED))))

    with open(values_path, "r", encoding="utf-8") as handle:
        values = json.load(handle)
    if not isinstance(values, list) or not values:
        _fail("values.json 必须是非空数组")

    carrier = _make_carrier("AI_DOMAIN_%s" % attr_name, attr_name,
                            _SUPPORTED[data_type], values)

    info = group.nodes.new("GeometryNodeObjectInfo")
    info.inputs["Object"].default_value = carrier
    if hasattr(info, "transform_space"):
        info.transform_space = "ORIGINAL"

    named = group.nodes.new("GeometryNodeInputNamedAttribute")
    named.data_type = _SUPPORTED[data_type]
    named.inputs["Name"].default_value = attr_name

    sample = group.nodes.new("GeometryNodeSampleIndex")
    sample.data_type = _SUPPORTED[data_type]
    sample.domain = "POINT"
    if hasattr(sample, "clamp"):
        sample.clamp = False

    index = group.nodes.new("GeometryNodeInputIndex")

    base = target.location
    sample.location = (base.x - 320, base.y - 160)
    named.location = (base.x - 560, base.y - 260)
    info.location = (base.x - 560, base.y - 60)
    index.location = (base.x - 560, base.y - 380)

    links = group.links
    for link in list(links):
        if link.to_socket == sock:
            links.remove(link)
    links.new(info.outputs["Geometry"], sample.inputs["Geometry"])
    links.new(named.outputs["Attribute"], sample.inputs["Value"])
    links.new(index.outputs["Index"], sample.inputs["Index"])
    links.new(sample.outputs["Value"], sock)

    geometry = _geometry_counts(obj)

    print("RESULT " + json.dumps({
        "ok": True,
        "carrier": carrier.name,
        "attribute": attr_name,
        "node": target_node,
        "input": sock.identifier,
        "input_name": sock.name,
        "domain": domain,
        "data_type": data_type,
        "elements": len(values),
        "geometry": geometry,
        "persisted": False,
    }, ensure_ascii=False))


def main() -> None:
    writeback(*_pick_args(sys.argv))


if __name__ == "__main__":
    main()
