import bpy

# Override existing extras?
override = True

# Extra blend shapes
shapekeys = [
    { "name": "mouthOpen", "mix": [
        { "name": "jawOpen", "value": 0.7 }
    ]},
    { "name": "mouthSmile", "mix": [
        { "name": "mouthSmileLeft", "value": 1.0 },
        { "name": "mouthSmileRight", "value": 1.0 }
    ]},
    { "name": "eyesClosed", "mix": [
        { "name": "eyeBlinkLeft", "value": 1.0 },
        { "name": "eyeBlinkRight", "value": 1.0 }
    ]},
    { "name": "eyesLookUp", "mix": [
        { "name": "eyeLookUpLeft", "value": 1.0 },
        { "name": "eyeLookUpRight", "value": 1.0 }
    ]},
    { "name": "eyesLookDown", "mix": [
        { "name": "eyeLookDownLeft", "value": 1.0 },
        { "name": "eyeLookDownRight", "value": 1.0 }
    ]}
]

# Oculus names used by TalkingHead and HeadAudio. These ARKit blends are
# approximations. A silence target is a lip-rest shape, not an open jaw.
VISEMES = {
    "sil": {"mouthClose": .18},
    "PP": {"mouthClose": .85, "mouthPressLeft": .35, "mouthPressRight": .35},
    "FF": {"jawOpen": .18, "mouthRollLower": .65, "mouthUpperUpLeft": .22, "mouthUpperUpRight": .22},
    "TH": {"jawOpen": .25, "tongueOut": .32},
    "DD": {"jawOpen": .24, "mouthLowerDownLeft": .26, "mouthLowerDownRight": .26},
    "kk": {"jawOpen": .38, "mouthFunnel": .24},
    "CH": {"jawOpen": .22, "mouthFunnel": .48, "mouthShrugUpper": .20},
    "SS": {"jawOpen": .12, "mouthStretchLeft": .43, "mouthStretchRight": .43},
    "nn": {"jawOpen": .18, "mouthClose": .20},
    "RR": {"jawOpen": .24, "mouthPucker": .42},
    "aa": {"jawOpen": .85},
    "E": {"jawOpen": .36, "mouthSmileLeft": .4, "mouthSmileRight": .4},
    "I": {"jawOpen": .16, "mouthStretchLeft": .58, "mouthStretchRight": .58},
    "O": {"jawOpen": .52, "mouthFunnel": .66},
    "U": {"jawOpen": .23, "mouthPucker": .85},
}


def build_extras(objects, include_visemes=False):
    # Source keys are resolved per mesh below, so a viseme can be built from keys that live on
    # different meshes (jaw on the body, tongueOut on the teeth). TalkingHead drives them by name.
    signatures = {tuple(sorted(mix.items())) for mix in VISEMES.values()}
    assert len(signatures) == len(VISEMES), "Viseme recipes must stay distinct"
    recipes = {row["name"]: {part["name"]: part["value"] for part in row["mix"]}
               for row in shapekeys}
    if include_visemes:
        recipes.update({"viseme_" + name: mix for name, mix in VISEMES.items()})
    for obj in objects:
        data = getattr(getattr(obj, "data", None), "shape_keys", None)
        if not data:
            continue
        keys = data.key_blocks
        saved = {key.name: key.value for key in keys}
        try:
            for name, mix in recipes.items():
                usable = {key: value for key, value in mix.items() if keys.get(key)}
                if not usable or (keys.get(name) and not override):
                    continue
                if keys.get(name):
                    obj.shape_key_remove(keys[name])
                for key in keys:
                    key.value = usable.get(key.name, 0)
                obj.shape_key_add(name=name, from_mix=True).value = 0
        finally:
            for key in keys:
                key.value = saved.get(key.name, 0)


if __name__ == "__main__":
    build_extras(bpy.context.scene.objects)
