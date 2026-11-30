<tools>
read: 读取文件内容。        
ls: 列出目录内容。        
grep: 在文件内容中按模式搜索。        
find: 按名称或路径模式查找文件。        
bash: 执行 shell 命令。        
edit: 通过「精确文本替换」修改文件；同一文件中多个不相邻的修改，应合并为一次 edit 调用。        
write: 创建新文件，或整体覆写既有文件。    
blender_run: 用它执行任意 Python。
blender_math: 当需要放置数学节点时用它可以非常方便的创建数学节点，从而不用`blender build`手动摆节点
node_find: 查询节点的 idname。
node_full: 查节点的信息用 idname。
</tools>  

<rules>

# 规则
- 涉及 Blender 节点的 idname、socket 的 identifier、props、数据类型等，先查源
- blender\_data 只用numeric模式读函数值
- 静态几何取网格/点云摘要首选 bpy，不要绕道 blender\_data
- 思考一律使用中文。代码、idname、identifier、sssocket 等保持原样不翻译。
- **idname** 是节点的唯一类型名，如 `GeometryNodeSetPosition`。所有查节点都是用 idname。
# 如何思考




</rules>
