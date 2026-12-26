package expo.modules.fsinference

import java.io.ByteArrayOutputStream

/**
 * Small networks written here as ONNX files, to reduce the output of another network where it lies
 * in native memory. The recogniser returns [1, T, 18710] floats, up to 30 MB per line; ONNX Runtime
 * finds the best class of every step many times faster than a loop over a copy on the Java heap,
 * and the published model files stay untouched.
 */
internal object TinyModels {
  /** `scores` [.., C] → `ids` (int64) and `best` (float), both [.., 1]. The first maximum wins. */
  fun argMax(): ByteArray = model {
    node("ArgMax", listOf("scores"), listOf("ids")) {
      attribute("axis", -1)
      attribute("keepdims", 1)
    }
    node("GatherElements", listOf("scores", "ids"), listOf("best")) { attribute("axis", -1) }
    input("scores", FLOAT)
    output("ids", INT64)
    output("best", FLOAT)
  }

  private const val FLOAT = 1L
  private const val INT64 = 7L
  private const val OPSET = 13L
  private const val IR_VERSION = 8L

  private fun model(graph: Graph.() -> Unit): ByteArray {
    val g = Graph().apply(graph)
    return Message().apply {
      int(1, IR_VERSION)
      message(8, Message().apply { int(2, OPSET) })
      message(7, g.build())
    }.bytes()
  }

  /** Field numbers are those of onnx.proto. */
  private class Graph {
    private val nodes = ArrayList<Message>()
    private val inputs = ArrayList<Message>()
    private val outputs = ArrayList<Message>()

    fun node(type: String, inputs: List<String>, outputs: List<String>, attributes: Node.() -> Unit) {
      nodes += Message().apply {
        inputs.forEach { string(1, it) }
        outputs.forEach { string(2, it) }
        string(4, type)
        Node(this).attributes()
      }
    }

    fun input(name: String, type: Long) {
      inputs += value(name, type)
    }

    fun output(name: String, type: Long) {
      outputs += value(name, type)
    }

    /** No shape: the networks work for any number of dimensions. */
    private fun value(name: String, type: Long) = Message().apply {
      string(1, name)
      message(2, Message().apply { message(1, Message().apply { int(1, type) }) })
    }

    fun build() = Message().apply {
      nodes.forEach { message(1, it) }
      string(2, "reduce")
      inputs.forEach { message(11, it) }
      outputs.forEach { message(12, it) }
    }
  }

  private class Node(private val message: Message) {
    fun attribute(name: String, value: Long) {
      message.message(5, Message().apply {
        string(1, name)
        int(3, value)
        int(20, 2) // INT
      })
    }

    fun attribute(name: String, value: Int) = attribute(name, value.toLong())
  }

  /** Just enough of the protobuf wire format. */
  private class Message {
    private val out = ByteArrayOutputStream()

    fun int(field: Int, value: Long) {
      varint((field shl 3).toLong())
      varint(value)
    }

    fun string(field: Int, value: String) = blob(field, value.toByteArray())
    fun message(field: Int, value: Message) = blob(field, value.bytes())
    fun bytes(): ByteArray = out.toByteArray()

    private fun blob(field: Int, value: ByteArray) {
      varint((field shl 3 or 2).toLong())
      varint(value.size.toLong())
      out.write(value, 0, value.size)
    }

    private fun varint(value: Long) {
      var v = value
      while (v and 0x7fL.inv() != 0L) {
        out.write((v.toInt() and 0x7f) or 0x80)
        v = v ushr 7
      }
      out.write(v.toInt())
    }
  }
}
