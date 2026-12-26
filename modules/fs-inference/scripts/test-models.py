"""Small networks with known answers for InferenceTest.kt.

    pip install onnx numpy && python3 scripts/test-models.py android/src/androidTest/assets/test
"""
import os
import sys

import numpy as np
import onnx
from onnx import TensorProto as T, helper as h, numpy_helper

FOLDER = sys.argv[1]


def save(name, nodes, inputs, outputs, **constants):
    values = lambda ports: [h.make_tensor_value_info(n, t, dims) for n, (t, dims) in ports.items()]
    graph = h.make_graph(nodes, name, values(inputs), values(outputs), [numpy_helper.from_array(v, k) for k, v in constants.items()])
    model = h.make_model(graph, opset_imports=[h.make_opsetid("", 18)], ir_version=9)
    onnx.checker.check_model(model, full_check=True)
    onnx.save(model, os.path.join(FOLDER, name + ".onnx"))


f32 = lambda *v: np.array(v, np.float32)
i64 = lambda *v: np.array(v, np.int64)
PLANES = [1, 3, "h", "w"]

# What goes in comes out, in three formats.
save("identity", [h.make_node("Identity", ["x"], ["y"])], {"x": (T.FLOAT, PLANES)}, {"y": (T.FLOAT, PLANES)})
save("identity_nhwc_u8", [h.make_node("Identity", ["x"], ["y"])], {"x": (T.UINT8, [1, "h", "w", 3])}, {"y": (T.UINT8, [1, "h", "w", 3])})
save("identity_fp16", [h.make_node("Identity", ["x"], ["y"])], {"x": (T.FLOAT16, PLANES)}, {"y": (T.FLOAT16, PLANES)})

# Twice the size, like super-resolution.
save("up2", [h.make_node("Resize", ["x", "", "scales"], ["y"], mode="linear", coordinate_transformation_mode="half_pixel")],
     {"x": (T.FLOAT, PLANES)}, {"y": (T.FLOAT, [1, 3, "h2", "w2"])}, scales=f32(1, 1, 2, 2))

# Two box blurs of 9 x 9: a pixel depends on 17 x 17 others, so careless tiles would show seams.
box = dict(group=3, kernel_shape=[9, 9], pads=[4] * 4)
save("blur", [h.make_node("Expand", ["part", "shape"], ["k"]), h.make_node("Conv", ["x", "k"], ["a"], **box), h.make_node("Conv", ["a", "k"], ["y"], **box)],
     {"x": (T.FLOAT, [1, 3, 128, 128])}, {"y": (T.FLOAT, [1, 3, 128, 128])}, part=f32(1 / 81), shape=i64(3, 1, 9, 9))

# Fills the masked part with orange, like inpainting. The rest gets darker: a paste that ignores the mask would show.
save("fill", [h.make_node("Mul", ["image", "half"], ["dark"]), h.make_node("Sub", ["one", "mask"], ["keep"]), h.make_node("Mul", ["dark", "keep"], ["a"]),
              h.make_node("Mul", ["mask", "orange"], ["b"]), h.make_node("Add", ["a", "b"], ["y"])],
     {"image": (T.FLOAT, PLANES), "mask": (T.FLOAT, [1, 1, "h", "w"])}, {"y": (T.FLOAT, PLANES)}, half=f32(0.5), one=f32(1), orange=f32(1, 0.5, 0).reshape(1, 3, 1, 1))

# Brightness as a probability, as logits, without a channel axis, and in a range nobody knows.
save("maps", [h.make_node("ReduceMean", ["x", "axis"], ["p"], keepdims=1), h.make_node("Clip", ["p", "low", "high"], ["c"]), h.make_node("Sub", ["one", "c"], ["q"]), h.make_node("Div", ["c", "q"], ["r"]),
              h.make_node("Log", ["r"], ["logits"]), h.make_node("Squeeze", ["p", "axis"], ["flat"]), h.make_node("Mul", ["p", "forty"], ["m"]), h.make_node("Sub", ["m", "seven"], ["wide"])],
     {"x": (T.FLOAT, PLANES)}, {"p": (T.FLOAT, [1, 1, "h", "w"]), "logits": (T.FLOAT, [1, 1, "h", "w"]), "flat": (T.FLOAT, [1, "h", "w"]), "wide": (T.FLOAT, [1, 1, "h", "w"])},
     axis=i64(1), low=np.float32(0.001), high=np.float32(0.999), one=f32(1), forty=f32(40), seven=f32(7))

# No pictures at all: whole numbers and floats in, every type out.
types = {"half": T.FLOAT16, "single": T.FLOAT, "double": T.DOUBLE, "whole": T.INT32, "positive": T.BOOL}
save("mixed", [h.make_node("Add", ["ids", "ids"], ["twice"]), h.make_node("Cast", ["ids"], ["f"], to=T.FLOAT), h.make_node("Mul", ["f", "gain"], ["single"]), h.make_node("Greater", ["single", "zero"], ["positive"]),
               h.make_node("Cast", ["single"], ["half"], to=T.FLOAT16), h.make_node("Cast", ["ids"], ["whole"], to=T.INT32), h.make_node("Cast", ["ids"], ["double"], to=T.DOUBLE)],
     {"ids": (T.INT64, [1, "n"]), "gain": (T.FLOAT, [1])}, {"twice": (T.INT64, [1, "n"]), **{k: (t, [1, "n"]) for k, t in types.items()}}, zero=f32(0))

# Slow enough to be stopped in the middle: sixty wide convolutions.
nodes = [h.make_node("Expand", ["part", "first"], ["k0"]), h.make_node("Expand", ["part", "wide"], ["k"]), h.make_node("Conv", ["x", "k0"], ["v0"], kernel_shape=[1, 1])]
nodes += [h.make_node("Conv", [f"v{i}", "k"], [f"v{i + 1}"], kernel_shape=[7, 7], pads=[3] * 4) for i in range(60)]
save("slow", nodes + [h.make_node("ReduceMean", ["v60", "all"], ["y"], keepdims=1)], {"x": (T.FLOAT, PLANES)}, {"y": (T.FLOAT, [1, 1, 1, 1])}, part=f32(1 / 1568), first=i64(32, 3, 1, 1), wide=i64(32, 32, 7, 7), all=i64(1, 2, 3))
