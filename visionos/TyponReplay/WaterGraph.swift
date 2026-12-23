// Written by tools/make_water.py: change it there, not here.
/// The water as a RealityKit shader graph (material /Root/Water), the 3D page's close water (static/js/sea3d.js).
let waterGraph = """
#usda 1.0
(
    defaultPrim = "Root"
    metersPerUnit = 1
    upAxis = "Y"
)
def Xform "Root"
{
    def Material "Water"
    {
        float2 inputs:offset = (0, 0)
        float2 inputs:wind = (0, -1)
        float2 inputs:gustShift = (0, 0)
        float2 inputs:shiftA = (0, 0)
        float2 inputs:shiftB = (0, 0)
        float2 inputs:shiftC = (0, 0)
        float2 inputs:shiftFoam = (0, 0)
        float2 inputs:uvScale = (1, 1)
        float inputs:ripple = 0.05
        float inputs:chop = 0.08
        float inputs:foam = 0.2
        float inputs:far = 0
        asset inputs:noise
        asset inputs:soft
        token outputs:mtlx:surface.connect = </Root/Water/Surface.outputs:out>
        def Shader "n0"
        {
            uniform token info:id = "ND_texcoord_vector2"
            int inputs:index = 0
            float2 outputs:out
        }
        def Shader "n1"
        {
            uniform token info:id = "ND_texcoord_vector2"
            int inputs:index = 1
            float2 outputs:out
        }
        def Shader "n2"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n0.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:uvScale>
            float2 outputs:out
        }
        def Shader "n3"
        {
            uniform token info:id = "ND_add_vector2"
            float2 inputs:in1.connect = </Root/Water/n2.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:offset>
            float2 outputs:out
        }
        def Shader "n4"
        {
            uniform token info:id = "ND_magnitude_vector2"
            float2 inputs:in.connect = </Root/Water/n2.outputs:out>
            float outputs:out
        }
        def Shader "n5"
        {
            uniform token info:id = "ND_smoothstep_float"
            float inputs:in.connect = </Root/Water/n4.outputs:out>
            float inputs:low = 25
            float inputs:high = 220
            float outputs:out
        }
        def Shader "n6"
        {
            uniform token info:id = "ND_max_float"
            float inputs:in1.connect = </Root/Water.inputs:far>
            float inputs:in2.connect = </Root/Water/n5.outputs:out>
            float outputs:out
        }
        def Shader "n7"
        {
            uniform token info:id = "ND_separate2_vector2"
            float2 inputs:in.connect = </Root/Water/n1.outputs:out>
            float outputs:outx
            float outputs:outy
        }
        def Shader "n8"
        {
            uniform token info:id = "ND_subtract_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:gustShift>
            float2 outputs:out
        }
        def Shader "n9"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n8.outputs:out>
            float2 inputs:in2 = (0.00192308, 0.00192308)
            float2 outputs:out
        }
        def Shader "n10"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n9.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:soft>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n11"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n10.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n12"
        {
            uniform token info:id = "ND_smoothstep_float"
            float inputs:in.connect = </Root/Water/n11.outputs:outx>
            float inputs:low = 0.35
            float inputs:high = 0.75
            float outputs:out
        }
        def Shader "n13"
        {
            uniform token info:id = "ND_subtract_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:shiftA>
            float2 outputs:out
        }
        def Shader "n14"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n13.outputs:out>
            float2 inputs:in2 = (0.0909091, 0.0909091)
            float2 outputs:out
        }
        def Shader "n15"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n14.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:noise>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n16"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n15.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n17"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2 = (0.8, 0.6)
            float outputs:out
        }
        def Shader "n18"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2 = (-0.6, 0.8)
            float outputs:out
        }
        def Shader "n19"
        {
            uniform token info:id = "ND_combine2_vector2"
            float inputs:in1.connect = </Root/Water/n17.outputs:out>
            float inputs:in2.connect = </Root/Water/n18.outputs:out>
            float2 outputs:out
        }
        def Shader "n20"
        {
            uniform token info:id = "ND_subtract_vector2"
            float2 inputs:in1.connect = </Root/Water/n19.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:shiftB>
            float2 outputs:out
        }
        def Shader "n21"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n20.outputs:out>
            float2 inputs:in2 = (0.232558, 0.232558)
            float2 outputs:out
        }
        def Shader "n22"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n21.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:noise>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n23"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n22.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n24"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2 = (0.5, -0.866)
            float outputs:out
        }
        def Shader "n25"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2 = (0.866, 0.5)
            float outputs:out
        }
        def Shader "n26"
        {
            uniform token info:id = "ND_combine2_vector2"
            float inputs:in1.connect = </Root/Water/n24.outputs:out>
            float inputs:in2.connect = </Root/Water/n25.outputs:out>
            float2 outputs:out
        }
        def Shader "n27"
        {
            uniform token info:id = "ND_add_vector2"
            float2 inputs:in1.connect = </Root/Water/n26.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:shiftC>
            float2 outputs:out
        }
        def Shader "n28"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n27.outputs:out>
            float2 inputs:in2 = (0.769231, 0.769231)
            float2 outputs:out
        }
        def Shader "n29"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n28.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:noise>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n30"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n29.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n31"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2 = (0.94, 0.34)
            float outputs:out
        }
        def Shader "n32"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2 = (-0.34, 0.94)
            float outputs:out
        }
        def Shader "n33"
        {
            uniform token info:id = "ND_combine2_vector2"
            float inputs:in1.connect = </Root/Water/n31.outputs:out>
            float inputs:in2.connect = </Root/Water/n32.outputs:out>
            float2 outputs:out
        }
        def Shader "n34"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n33.outputs:out>
            float2 inputs:in2 = (0.0243902, 0.0243902)
            float2 outputs:out
        }
        def Shader "n35"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n34.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:noise>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n36"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n35.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n37"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1 = 0.7
            float inputs:in2.connect = </Root/Water/n12.outputs:out>
            float outputs:out
        }
        def Shader "n38"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1 = 0.65
            float inputs:in2.connect = </Root/Water/n37.outputs:out>
            float outputs:out
        }
        def Shader "n39"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water.inputs:ripple>
            float inputs:in2.connect = </Root/Water/n38.outputs:out>
            float outputs:out
        }
        def Shader "n40"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n16.outputs:outx>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n41"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n23.outputs:outx>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n42"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n40.outputs:out>
            float inputs:in2.connect = </Root/Water/n41.outputs:out>
            float outputs:out
        }
        def Shader "n43"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n30.outputs:outx>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n44"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n43.outputs:out>
            float inputs:in2 = 1.1
            float outputs:out
        }
        def Shader "n45"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n42.outputs:out>
            float inputs:in2.connect = </Root/Water/n44.outputs:out>
            float outputs:out
        }
        def Shader "n46"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n45.outputs:out>
            float inputs:in2 = 3.464
            float outputs:out
        }
        def Shader "n47"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n46.outputs:out>
            float inputs:in2.connect = </Root/Water/n39.outputs:out>
            float outputs:out
        }
        def Shader "n48"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n36.outputs:outx>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n49"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n48.outputs:out>
            float inputs:in2 = 6
            float outputs:out
        }
        def Shader "n50"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n49.outputs:out>
            float inputs:in2.connect = </Root/Water.inputs:chop>
            float outputs:out
        }
        def Shader "n51"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n47.outputs:out>
            float inputs:in2.connect = </Root/Water/n50.outputs:out>
            float outputs:out
        }
        def Shader "n52"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n51.outputs:out>
            float inputs:in2 = -1
            float outputs:out
        }
        def Shader "n53"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n16.outputs:outy>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n54"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n23.outputs:outy>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n55"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n53.outputs:out>
            float inputs:in2.connect = </Root/Water/n54.outputs:out>
            float outputs:out
        }
        def Shader "n56"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n30.outputs:outy>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n57"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n56.outputs:out>
            float inputs:in2 = 1.1
            float outputs:out
        }
        def Shader "n58"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n55.outputs:out>
            float inputs:in2.connect = </Root/Water/n57.outputs:out>
            float outputs:out
        }
        def Shader "n59"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n58.outputs:out>
            float inputs:in2 = 3.464
            float outputs:out
        }
        def Shader "n60"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n59.outputs:out>
            float inputs:in2.connect = </Root/Water/n39.outputs:out>
            float outputs:out
        }
        def Shader "n61"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n36.outputs:outy>
            float inputs:in2 = 0.5
            float outputs:out
        }
        def Shader "n62"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n61.outputs:out>
            float inputs:in2 = 6
            float outputs:out
        }
        def Shader "n63"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n62.outputs:out>
            float inputs:in2.connect = </Root/Water.inputs:chop>
            float outputs:out
        }
        def Shader "n64"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n60.outputs:out>
            float inputs:in2.connect = </Root/Water/n63.outputs:out>
            float outputs:out
        }
        def Shader "n65"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n64.outputs:out>
            float inputs:in2 = -1
            float outputs:out
        }
        def Shader "n66"
        {
            uniform token info:id = "ND_combine3_vector3"
            float inputs:in1.connect = </Root/Water/n52.outputs:out>
            float inputs:in2.connect = </Root/Water/n65.outputs:out>
            float inputs:in3 = 1
            float3 outputs:out
        }
        def Shader "n67"
        {
            uniform token info:id = "ND_normalize_vector3"
            float3 inputs:in.connect = </Root/Water/n66.outputs:out>
            float3 outputs:out
        }
        def Shader "n68"
        {
            uniform token info:id = "ND_subtract_vector2"
            float2 inputs:in1.connect = </Root/Water/n3.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:shiftFoam>
            float2 outputs:out
        }
        def Shader "n69"
        {
            uniform token info:id = "ND_separate2_vector2"
            float2 inputs:in.connect = </Root/Water.inputs:wind>
            float outputs:outx
            float outputs:outy
        }
        def Shader "n70"
        {
            uniform token info:id = "ND_separate2_vector2"
            float2 inputs:in.connect = </Root/Water/n68.outputs:out>
            float outputs:outx
            float outputs:outy
        }
        def Shader "n71"
        {
            uniform token info:id = "ND_dotproduct_vector2"
            float2 inputs:in1.connect = </Root/Water/n68.outputs:out>
            float2 inputs:in2.connect = </Root/Water.inputs:wind>
            float outputs:out
        }
        def Shader "n72"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n70.outputs:outy>
            float inputs:in2.connect = </Root/Water/n69.outputs:outx>
            float outputs:out
        }
        def Shader "n73"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n70.outputs:outx>
            float inputs:in2.connect = </Root/Water/n69.outputs:outy>
            float outputs:out
        }
        def Shader "n74"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1.connect = </Root/Water/n72.outputs:out>
            float inputs:in2.connect = </Root/Water/n73.outputs:out>
            float outputs:out
        }
        def Shader "n75"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n71.outputs:out>
            float inputs:in2 = 0.3
            float outputs:out
        }
        def Shader "n76"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n74.outputs:out>
            float inputs:in2 = 2.3
            float outputs:out
        }
        def Shader "n77"
        {
            uniform token info:id = "ND_combine2_vector2"
            float inputs:in1.connect = </Root/Water/n75.outputs:out>
            float inputs:in2.connect = </Root/Water/n76.outputs:out>
            float2 outputs:out
        }
        def Shader "n78"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n77.outputs:out>
            float2 inputs:in2 = (0.027027, 0.027027)
            float2 outputs:out
        }
        def Shader "n79"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n78.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:soft>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n80"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n79.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n81"
        {
            uniform token info:id = "ND_smoothstep_float"
            float inputs:in.connect = </Root/Water/n80.outputs:outx>
            float inputs:low = 0.52
            float inputs:high = 0.72
            float outputs:out
        }
        def Shader "n82"
        {
            uniform token info:id = "ND_combine2_vector2"
            float inputs:in1.connect = </Root/Water/n74.outputs:out>
            float inputs:in2.connect = </Root/Water/n71.outputs:out>
            float2 outputs:out
        }
        def Shader "n83"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n82.outputs:out>
            float2 inputs:in2 = (0.0149254, 0.0149254)
            float2 outputs:out
        }
        def Shader "n84"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n83.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:soft>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n85"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n84.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n86"
        {
            uniform token info:id = "ND_smoothstep_float"
            float inputs:in.connect = </Root/Water/n85.outputs:outx>
            float inputs:low = 0.45
            float inputs:high = 0.7
            float outputs:out
        }
        def Shader "n87"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n81.outputs:out>
            float inputs:in2.connect = </Root/Water/n86.outputs:out>
            float outputs:out
        }
        def Shader "n88"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n87.outputs:out>
            float inputs:in2.connect = </Root/Water.inputs:foam>
            float outputs:out
        }
        def Shader "n89"
        {
            uniform token info:id = "ND_max_float"
            float inputs:in1.connect = </Root/Water/n7.outputs:outx>
            float inputs:in2.connect = </Root/Water/n88.outputs:out>
            float outputs:out
        }
        def Shader "n90"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n68.outputs:out>
            float2 inputs:in2 = (0.166667, 0.166667)
            float2 outputs:out
        }
        def Shader "n91"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n90.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:noise>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n92"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n91.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n93"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n92.outputs:outz>
            float inputs:in2 = 0.6
            float outputs:out
        }
        def Shader "n94"
        {
            uniform token info:id = "ND_combine2_vector2"
            float inputs:in1.connect = </Root/Water/n70.outputs:outy>
            float inputs:in2.connect = </Root/Water/n70.outputs:outx>
            float2 outputs:out
        }
        def Shader "n95"
        {
            uniform token info:id = "ND_multiply_vector2"
            float2 inputs:in1.connect = </Root/Water/n94.outputs:out>
            float2 inputs:in2 = (0.434783, 0.434783)
            float2 outputs:out
        }
        def Shader "n96"
        {
            uniform token info:id = "ND_image_vector4"
            float2 inputs:texcoord.connect = </Root/Water/n95.outputs:out>
            asset inputs:file.connect = </Root/Water.inputs:noise>
            string inputs:uaddressmode = "periodic"
            string inputs:vaddressmode = "periodic"
            float4 outputs:out
        }
        def Shader "n97"
        {
            uniform token info:id = "ND_separate4_vector4"
            float4 inputs:in.connect = </Root/Water/n96.outputs:out>
            float outputs:outx
            float outputs:outy
            float outputs:outz
            float outputs:outw
        }
        def Shader "n98"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n97.outputs:outz>
            float inputs:in2 = 0.4
            float outputs:out
        }
        def Shader "n99"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n93.outputs:out>
            float inputs:in2.connect = </Root/Water/n98.outputs:out>
            float outputs:out
        }
        def Shader "n100"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1 = 0.95
            float inputs:in2.connect = </Root/Water/n89.outputs:out>
            float outputs:out
        }
        def Shader "n101"
        {
            uniform token info:id = "ND_subtract_float"
            float inputs:in1 = 1.25
            float inputs:in2.connect = </Root/Water/n89.outputs:out>
            float outputs:out
        }
        def Shader "n102"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n99.outputs:out>
            float inputs:in2 = 0.25
            float outputs:out
        }
        def Shader "n103"
        {
            uniform token info:id = "ND_smoothstep_float"
            float inputs:in.connect = </Root/Water/n102.outputs:out>
            float inputs:low.connect = </Root/Water/n100.outputs:out>
            float inputs:high.connect = </Root/Water/n101.outputs:out>
            float outputs:out
        }
        def Shader "n104"
        {
            uniform token info:id = "ND_smoothstep_float"
            float inputs:in.connect = </Root/Water/n4.outputs:out>
            float inputs:low = 30
            float inputs:high = 120
            float outputs:out
        }
        def Shader "n105"
        {
            uniform token info:id = "ND_mix_float"
            float inputs:fg = 0.55
            float inputs:bg.connect = </Root/Water/n103.outputs:out>
            float inputs:mix.connect = </Root/Water/n104.outputs:out>
            float outputs:out
        }
        def Shader "n106"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n89.outputs:out>
            float inputs:in2.connect = </Root/Water/n105.outputs:out>
            float outputs:out
        }
        def Shader "n107"
        {
            uniform token info:id = "ND_mix_color3"
            color3f inputs:fg = (0.0143, 0.0682, 0.0561)
            color3f inputs:bg = (0.0086, 0.0433, 0.0413)
            float inputs:mix.connect = </Root/Water/n7.outputs:outy>
            color3f outputs:out
        }
        def Shader "n108"
        {
            uniform token info:id = "ND_mix_color3"
            color3f inputs:fg = (0.75, 0.78, 0.8)
            color3f inputs:bg.connect = </Root/Water/n107.outputs:out>
            float inputs:mix.connect = </Root/Water/n106.outputs:out>
            color3f outputs:out
        }
        def Shader "n109"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n39.outputs:out>
            float inputs:in2 = 0.6
            float outputs:out
        }
        def Shader "n110"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1 = 0.05
            float inputs:in2.connect = </Root/Water/n109.outputs:out>
            float outputs:out
        }
        def Shader "n111"
        {
            uniform token info:id = "ND_multiply_float"
            float inputs:in1.connect = </Root/Water/n6.outputs:out>
            float inputs:in2 = 0.2
            float outputs:out
        }
        def Shader "n112"
        {
            uniform token info:id = "ND_add_float"
            float inputs:in1.connect = </Root/Water/n110.outputs:out>
            float inputs:in2.connect = </Root/Water/n111.outputs:out>
            float outputs:out
        }
        def Shader "n113"
        {
            uniform token info:id = "ND_mix_float"
            float inputs:fg = 0.75
            float inputs:bg.connect = </Root/Water/n112.outputs:out>
            float inputs:mix.connect = </Root/Water/n106.outputs:out>
            float outputs:out
        }
        def Shader "Surface"
        {
            uniform token info:id = "ND_realitykit_pbr_surfaceshader"
            color3f inputs:baseColor.connect = </Root/Water/n108.outputs:out>
            float3 inputs:normal.connect = </Root/Water/n67.outputs:out>
            float inputs:roughness.connect = </Root/Water/n113.outputs:out>
            float inputs:metallic = 0
            float inputs:specular = 0.5
            token outputs:out
        }
    }
}
"""
