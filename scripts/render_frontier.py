"""Bake legacy concept meshes for reference only. Python 3.11, Mitsuba 3.9, NumPy, Pillow.
Run from the repository root. Optional arguments select individual buildings.
"""
from math import sin, cos, pi, tau, radians
from pathlib import Path
import sys
import tempfile

import mitsuba as mi
import numpy as np
from numpy import array as Vector
from PIL import Image

OUTPUT = Path(tempfile.gettempdir()) / "frontier-concepts"
IVORY, SAND, BLUE, IRON, BLACK, COPPER, RED, GLASS, LAMP, HOT, WOOD = range(11)
PALETTE = ['e3d3af','c7a77b','2a6370','475360','161e29','b07640','b53d20',
           '184357','4edcff','ff8124','79432b']
verts, faces, colors = [], [], []


def shape(points, polygons, mat):
    i = len(verts)
    verts.extend(points)
    for face in polygons:
        faces.append([i + p for p in face])
        colors.append(mat)


def box(x, y, z, w, d, h, mat=IVORY, angle=0, taper=1):
    # All heights measured from the foot of the component.
    c, s = cos(angle), sin(angle)
    shape([(x + k*(a*w*c-b*d*s)/2, y + k*(b*d*c+a*w*s)/2, z+dz)
           for dz, k in [(0, 1), (h, taper)] for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]],
          [(3,2,1,0),(4,5,6,7)] + [(i,(i+1)%4,(i+1)%4+4,i+4) for i in range(4)], mat)


def tube(a, b, radius, mat=IRON, end=None, n=12):
    axis = Vector(b)-Vector(a)
    axis = axis / np.linalg.norm(axis)
    u = np.cross(axis, [0,1,0] if abs(axis[2]) > .8 else [0,0,1])
    u /= np.linalg.norm(u)
    v = np.cross(axis,u)
    shape([Vector(p) + r*(cos(i*tau/n)*u + sin(i*tau/n)*v)
           for p,r in [(a,radius),(b,radius if end is None else end)] for i in range(n)],
          [range(n-1,-1,-1), range(n,n*2)] +
          [(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)], mat)


def drum(x,y,z,r,h,m=IVORY,top=None,n=48):
    tube((x,y,z),(x,y,z+h),r,m,top,n)


def ring(x,y,z,r,count,w,d,h,m,offset=0):
    for i in range(count):
        a = (i+offset)*tau/count
        box(x+r*sin(a), y-r*cos(a), z, w,d,h,m,a)


def dome(x,y,z,r,m):
    drum(x,y,z,r*1.07,.12,IRON)
    drum(x,y,z+.12,r*1.04,.11,COPPER)
    for i in range(12):
        a, b = i*pi/26, (i+1)*pi/26
        drum(x,y,z+.23+.75*r*sin(a),r*cos(a),.75*r*(sin(b)-sin(a)),m,r*cos(b))
    drum(x,y,z+.23+.74*r,.15*r,.12,COPPER)
    drum(x,y,z+.32+.74*r,.11*r,.08,IRON)


def finial(x,y,z,h):
    for f, radius, mat in [(0,.19,IRON),(.29,.13,IVORY),(.53,.083,COPPER),(.76,.042,IRON)]:
        drum(x,y,z+f*h,radius,.29*h,mat,n=12)
    for i in range(4):
        drum(x,y,z+(.36+i*.05)*h,.18,.055,IRON,n=16)
    drum(x,y,z+h,.069,.14,HOT,n=12)


def turret(x,y,z,r,h,m,lights=LAMP):
    drum(x,y,z,r*1.11,.42,IRON,r*1.06)
    drum(x,y,z+.39,r*1.06,h-.39,SAND,r*.89)
    ring(x,y,z+.28,r*.95,12,.44,.41,h*.57,IVORY,.5)
    drum(x,y,z+h*.58,r*1.03,h*.12,m,r*1.11)
    drum(x,y,z+h*.70,r*.97,h*.21,GLASS)
    drum(x,y,z+h*.734,r*.98,.084,lights)
    ring(x,y,z+h*.69,r*.984,16,.13,.16,h*.23,IRON)
    drum(x,y,z+h*.90,r*1.13,h*.1,IVORY,r*1.06)
    drum(x,y,z+h,r*.94,.14,m)
    drum(x,y,z+h+.14,r*.82,.07,IRON)


def entrance(x,y,z,w,h):
    for i in range(4):
        box(x,y-.82+i*.2,z+i*.10,w*1.22-i*.12,1.22-i*.17,.11,SAND)
    box(x,y,z+.38,w+.5,.9,h,IVORY,taper=.91)
    box(x,y-.5,z+.38,w,.26,h-.21,IRON)
    box(x,y-.65,z+.38,.81*w,.1,h-.41,BLACK)
    for side in [-1,1]:
        box(x+side*.178*w,y-.71,z+.4,.34*w,.035,h-.56,BLUE)
        box(x+side*.42*w,y-.67,z+.97,.075,.06,.69,HOT)
        for i in range(4):
            box(x+side*.18*w,y-.74,z+.61+i*.1,.18*w,.05,.038,IRON)
    box(x,y-.69,z+h-.025,.72*w,.06,.08,LAMP)
    box(x,y-.4,z+h+.23,w+.68,1.26,.19,RED)


def chiller(x,y,z,w=1.5):
    box(x,y,z,w,1,.55,IRON)
    for i in range(7):
        box(x+w*(i-3)/8,y,z+.43,w*.066,1.05,.22,SAND)
    box(x,y-.51,z+.11,w*.7,.05,.13,BLACK)


def wing(x,y,w,d,h,m):
    box(x,y,0,w+.34,d+.34,.39,IRON)
    box(x,y,.36,w,d,h-.36,IVORY,taper=.96)
    box(x,y,h-.7,w+.06,d+.06,.45,GLASS)
    box(x,y,h-.6,w+.07,d+.07,.053,LAMP)
    box(x,y,h-.27,w+.32,d+.32,.28,m)
    box(x,y,h,w-.12,d-.12,.13,SAND)
    for i in range(int(w)):
        p = x+(i+.5)*w/int(w)-w/2
        box(p,y-d/2,.31,.16,.34,h-.52,IVORY)
    for i in range(int(d)):
        p = y+(i+.5)*d/int(d)-d/2
        box(x+w/2,p,.31,.31,.19,h-.52,SAND)
    chiller(x+w*.22,y,h+.12,w*.35)


def hall():
    drum(0,0,0,6.7,.56,IRON)
    drum(0,0,.52,6.55,2.86,IVORY,6.19)
    ring(0,0,.38,6.36,28,.5,.63,2.91,SAND)
    drum(0,0,3.36,6.6,.42,BLUE,6.45)
    drum(0,0,3.77,6.12,.16,COPPER)
    turret(0,0,3.87,4.22,3.4,BLUE)
    dome(0,0,7.42,3.48,BLUE)
    ring(0,0,3.87,5.48,21,1,.38,.26,IVORY)
    for side in [-1,1]:
        turret(side*6.05,-.72,0,1.86,5.7,RED)
        dome(side*6.05,-.72,5.86,1.36,IVORY)
        finial(side*5.72,1.47,3,5.78)
        turret(side*2.45,-5.53,0,1.14,4.45,BLUE)
        finial(side*2.45,-5.53,4.58,1.73)
    ring(0,0,4.53,4.21,32,.33,.29,.82,BLUE)
    ring(0,0,4.67,4.35,32,.15,.07,.51,HOT)
    ring(0,0,1.45,6.47,28,.56,.18,1.01,BLUE,.5)
    ring(0,0,1.49,6.56,28,.31,.09,.91,GLASS,.5)
    for s in [-1,1]:
        cable((s*5.72,1.47,8.2),(s*2.45,-5.53,5.85),1.04)
    entrance(0,-6.45,0,3.23,3.46)


def tower():
    drum(0,0,0,3.05,.54,IRON,2.86)
    drum(0,0,.53,2.76,4.4,IVORY,1.96)
    drum(0,0,4.87,2.06,9.42,BLUE,1.45)
    for i in range(8):
        a = tau*i/8
        tube((2.45*cos(a),2.45*sin(a),.44),(1.45*cos(a),1.45*sin(a),14.37),.42,SAND,.19,6)
    for z,r in [(4.48,2.39),(8.88,2.07),(13.21,1.94)]:
        drum(0,0,z,r,.32,IRON)
        drum(0,0,z+.32,r-.08,.13,COPPER)
    drum(0,0,13.57,1.77,1.31,IRON,3.42)
    drum(0,0,14.87,3.47,.52,RED)
    drum(0,0,15.38,2.97,1.65,GLASS,3.24)
    drum(0,0,15.63,3.04,.11,LAMP)
    ring(0,0,15.31,3.14,16,.14,.27,1.76,IRON)
    drum(0,0,17,3.66,.35,IVORY,3.48)
    drum(0,0,17.34,3.12,.26,BLUE,2.82)
    dome(0,0,17.58,1.74,IVORY)
    finial(1.82,.62,17.53,3.13)
    finial(-1.55,.95,17.53,2.2)
    for i in range(4):
        drum(0,0,11.62+i*.22,1.79,.083,IRON)
    ring(0,0,6.04,1.95,8,.16,.09,1.92,LAMP,.5)
    entrance(0,-2.36,0,1.64,2.37)


def house():
    drum(0,0,0,3.62,.38,SAND)
    drum(0,0,.36,3.45,2.85,IVORY,3.15)
    ring(0,0,1.53,3.29,14,.67,.19,.79,IRON)
    ring(0,0,1.62,3.38,14,.42,.09,.58,HOT)
    drum(0,0,3.19,3.36,.18,RED)
    dome(0,0,3.37,2.87,IVORY)
    entrance(0,-3.19,0,1.7,2.24)
    drum(2.46,-1.97,.13,1.06,2.18,SAND)
    dome(2.46,-1.97,2.31,.91,BLUE)
    finial(-2.92,-.71,1.9,3.44)
    for i in range(3):
        drum(2.46,-1.97,.61+i*.19,1.08,.074,COPPER)
    drum(0,0,3,3.29,.11,IRON)
    for i in range(3):
        drum(0,0,5.36+i*.11,1.56-i*.19,.062,SAND)
    chiller(1.41,-3.17,.15,.82)


def cable(a,b,sag=.44):
    prev = Vector(a)
    for i in range(1,13):
        t = i/12
        point = (1-t)*Vector(a)+t*Vector(b)-Vector([0,0,4*t*(1-t)*sag])
        tube(prev,point,.037,BLACK,n=6)
        prev = point


def tank(x,y,z,r,h,m):
    drum(x,y,z,r,h,m)
    for fraction in [.04,.25,.85]:
        drum(x,y,z+h*fraction,r+.053,.12,IRON)
    drum(x,y,z+h,r,.21,SAND,r*.74)
    drum(x,y,z+h+.21,r*.56,.12,IRON)


def stack(x,y,z,r,h):
    drum(x,y,z,r,h,IRON,r*.76)
    for i in range(4):
        drum(x,y,z+h*(.54+i*.1),r*.92,.22,COPPER)
    drum(x,y,z+h-.27,r*.85,.17,HOT)
    drum(x,y,z+h,r*.94,.2,IRON)
    drum(x,y,z+h+.2,r*.74,.02,BLACK)


def crates(x,y):
    for dx,z in [(0,0),(1.01,0),(.32,.76)]:
        box(x+dx,y,z,.96,.81,.75,COPPER)
        for s in [-1,1]:
            box(x+dx+s*.32,y,z,.083,.85,.79,IRON)
        box(x+dx,y-.418,z+.42,.33,.04,.11,SAND)


def mill():
    # Grain processor with two ribbed silos and a transverse intake turbine.
    wing(0,0,7.36,5.1,3.26,BLUE)
    for x,h in [(-2.15,5.24),(.68,4.37)]:
        tank(x,.45,3.3,1.27,h,IVORY)
        dome(x,.45,3.3+h,1.11,RED)
        for i in range(5):
            drum(x,.45,4.9+i*.28,1.31,.065,COPPER)
    entrance(-1.94,-2.38,0,1.8,2.1)
    for y,r,m in [(-2.66,2.06,IRON),(-2.86,1.88,SAND),(-3.04,1.69,BLUE),(-3.15,1.58,BLACK)]:
        tube((1.62,y+.24,2.47),(1.62,y,2.47),r,m,n=48)
    for i in range(14):
        a = i*tau/14
        tube((1.62,-3.21,2.47),(1.62+1.41*cos(a),-3.21,2.47+1.41*sin(a)),.06,IVORY,.18,5)
    tube((1.62,-3.12,2.47),(1.62,-3.54,2.47),.51,COPPER,.34,32)
    tank(3.95,.6,0,.85,4.28,BLUE)
    finial(2.8,1.78,3.32,3.77)


def gantry(x,y,z,w,h,m):
    for side in [-1,1]:
        px = x+side*w/2
        box(px,y,z,.37,.62,h,IRON)
        for i in range(4):
            box(px,y,z+h*i/4,.57,.8,.26,m)
        tube((px,y,z+h*.69),(px-side*w*.21,y,z+h),.16,IRON,n=6)
    box(x,y,z+h,w+.73,.85,.57,m)
    box(x,y-.44,z+h+.15,w*.81,.07,.15,BLACK)
    box(x+.33,y,z+h-.4,1.15,.98,.48,IRON)
    for dx in [.16,.5]:
        tube((x+dx,y,z+h-.35),(x+dx,y,z+h-1.69),.04,BLACK)
    box(x+.33,y,z+h-1.8,.62,.59,.32,COPPER)


def lumber():
    wing(-2.52,.45,4.6,5.28,3.94,BLUE)
    entrance(-3.2,-2.04,0,1.62,2.51)
    stack(-3.9,1.72,4,.56,3.56)
    gantry(1.85,-.55,0,5.16,5.91,RED)
    cable((-3.9,1.7,6.41),(-.75,-.55,6.13),.86)
    for i in range(4):
        for j in range(4-i):
            x = .16+j*.94+i*.47
            z = .65+i*.81
            tube((x,-3.09,z),(x,2.38,z),.46,WOOD)
            tube((x,-3.13,z),(x,-3.08,z),.37,SAND)
            tube((x,-3.16,z),(x,-3.12,z),.22,COPPER)
    for x in [-.53,3.64]:
        box(x,-.28,0,.19,5.24,1.66,IRON)
    tank(-1.34,-2.14,0,.65,2.29,RED)
    crates(-2.55,-3.47)


def mine():
    wing(-.36,.35,7.14,4.46,3.68,RED)
    gantry(-.88,.62,3.71,3.2,4.45,COPPER)
    for side in [-1,1]:
        tube((-.88+side*1.58,-1.16,3.63),(-.88+side*1.58,.64,8.21),.25,IRON)
        box(-.88+side*1.96,-2.11,0,.68,1.18,3.53,IRON,taper=.72)
        box(-.88+side*1.96,-2.75,1.33,.14,.16,1.22,HOT)
        box(-.88+side*.76,-3.37,.09,.15,3.01,.19,COPPER)
    box(-.88,-2,0,3.4,.12,3.26,BLACK)
    box(-.88,-2.18,3.04,3.62,.71,.15,HOT)
    for i in range(8):
        box(-.88,-2.38-i*.32,.01,2.07,.21,.11,IRON)
    tank(3.34,.66,0,1.06,4.77,BLUE)
    for i in range(16):
        drum(2.36+sin(i*2)*1.41,-2.64+cos(i)*.72,0,.58,1.45-i*.06,
             [IRON,COPPER,SAND][i%3],.31,5)
    stack(1.64,1.69,3.73,.44,2.76)


def barracks():
    wing(0,.32,10.84,6.72,4.43,RED)
    wing(0,.88,6.92,4.14,6.59,BLUE)
    for s in [-1,1]:
        turret(s*4.49,-2.37,0,1.68,5.14,BLUE)
        finial(s*4.49,-2.37,5.25,2.34)
        box(s*2.42,-3.33,.38,.88,.31,3.44,RED)
        box(s*2.42,-3.51,1.85,.23,.07,1.55,IVORY)
        for i in range(3):
            chiller(s*4.43,i*1.22,4.53,1.36)
    entrance(0,-3.2,0,3.16,3.3)
    dome(-1.09,.87,6.71,1.83,IVORY)
    finial(2.53,2.16,6.72,3.38)
    cable((2.53,2.16,9.14),(4.49,-2.37,6.84))


def stable():
    # Open skiff bays, each with a suspended blue repulsor cradle.
    wing(-4.62,.32,3.28,6.62,4.39,BLUE)
    entrance(-4.59,-2.84,0,1.82,2.53)
    turret(-4.53,.81,4.46,1.67,2.37,RED)
    finial(-4.53,.81,6.97,1.82)
    box(1.38,.35,0,9.1,6.22,.21,IRON)
    box(1.38,3.21,0,9.1,.38,4.28,BLACK)
    for i in range(4):
        x = -2.96+i*2.93
        box(x,.26,0,.44,6.13,3.87,SAND,taper=.71)
        box(x,-2.81,.8,.19,.32,2.1,LAMP)
        if i == 3:
            break
        box(x+1.46,.14,3.84,2.94,6.93,.42,RED)
        box(x+1.46,.14,4.26,2.85,6.72,.31,IVORY,taper=.94)
        chiller(x+1.46,1.68,4.55,2.08)
        box(x+1.46,-1.2,.24,1.89,4.08,.21,BLUE)
        tube((x+1.46,.12,1.17),(x+1.46,-3.72,1.17),.87,BLUE,.29,8)
        for s in [-1,1]:
            tube((x+1.46+s*.59,-.54,1.15),(x+1.46+s*.59,-3.13,1.15),.24,IRON,.14)
    crates(4.46,-3.36)


def foundry():
    wing(0,0,10.43,6.95,4.1,IRON)
    for i in range(3):
        x = i*2.45-3.34
        stack(x,1.27,4.19,.84,6.11-i*.76)
        tank(x,-.95,4.16,.89,1.71,RED)
    entrance(-3.43,-3.34,0,1.89,2.36)
    drum(.81,-2.83,0,2.21,3.94,IRON)
    drum(.81,-2.83,3.93,2.28,1.66,COPPER,1.23)
    ring(.81,-2.83,1,2.18,16,.43,.18,2.13,HOT)
    for i in range(3):
        drum(.81,-2.83,.72+i*1.28,2.37,.19,BLACK)
    stack(.81,-2.83,5.58,1.2,1.65)
    tank(4.5,-2.19,.05,1.15,5.37,BLUE)
    crates(3.94,-4.51)


def castle():
    box(0,0,0,18,13,.84,IRON)
    box(0,0,.83,17.8,12.8,5.19,SAND,taper=.92)
    box(0,0,5.92,17.6,12.68,.56,BLUE)
    for i in range(12):
        box((i-5.5)*1.44,-6.16,.5,.52,1.33,6.32,IVORY,taper=.72)
    for i in range(8):
        box(8.71,(i-3.5)*1.49,.5,1.18,.46,6.32,IVORY,taper=.72)
    turret(0,.7,6.35,5.76,5.22,BLUE)
    turret(0,.7,11.69,3.83,3.68,RED)
    dome(0,.7,15.56,2.93,BLUE)
    for s in [-1,1]:
        for y,h in [(-5.51,8.45),(4.93,12.4)]:
            x = s*8.18
            turret(x,y,0,2.81,h,BLUE)
            turret(x,y,h+.1,1.92,2.04,RED)
            dome(x,y,h+2.28,1.44,IVORY)
            finial(x-.95,y+.92,h+2.29,2.83)
        turret(s*3.28,-6.42,0,1.67,7.84,RED)
        finial(s*3.28,-6.42,8.04,2.22)
        box(s*1.81,-6.91,4.87,.73,.37,2.34,RED)
        chiller(s*5.51,-4.66,6.43,1.69)
    entrance(0,-6.93,0,4.54,4.72)
    box(0,-6.71,5.08,4.93,1.19,1.55,BLUE)
    for i in range(7):
        box((i-3)*.57,-7.32,5.47,.22,.08,.82,LAMP)


def rgb(value):
    return {'type':'rgb', 'value':list(value)}


def geometry(tmp):
    result = {}
    for mat,hexcode in enumerate(PALETTE):
        polygons = [f for f, m in zip(faces,colors) if m == mat]
        if not polygons:
            continue
        obj = Path(tmp)/f'{mat}.obj'
        with obj.open('w') as file:
            for v in verts:
                print('v',*v,file=file)
            for f in polygons:
                for i in range(2,len(f)):
                    print('f',f[0]+1,f[i-1]+1,f[i]+1,file=file)
        col = (np.frombuffer(bytes.fromhex(hexcode),np.uint8)/255)**2.2
        shape = {'type':'obj','filename':str(obj),'face_normals':True,
                 'bsdf':{'type':'diffuse','reflectance':rgb(col)}}
        if mat in (HOT,LAMP):
            shape['emitter'] = {'type':'area','radiance':rgb(col*3.5)}
        if mat in (IRON,BLUE,COPPER,GLASS):
            shape['bsdf'] = {'type':'roughplastic','alpha':.26,'diffuse_reflectance':rgb(col)}
        result[f'm{mat}'] = shape
    return result


def bake(name, model):
    verts.clear()
    faces.clear()
    colors.clear()
    model()
    az, el = radians(27), radians(26)
    right = Vector([cos(az),sin(az),0])
    up = Vector([-sin(az)*sin(el),cos(az)*sin(el),cos(el)])
    view = np.cross(right,up)
    xs, ys = verts @ right, verts @ up
    width, height = np.ptp(xs)*1.025, np.ptp(ys)*1.025
    center = right*(min(xs)+max(xs))/2 + up*(min(ys)+max(ys))/2
    T = mi.ScalarTransform4f
    cam = T.look_at(origin=center+view*65,target=center,up=[0,0,1]) @ T.scale([width/2]*3)
    density = (1320 if name == 'castle' else 940) / max(width,height)
    sensor = {'type':'orthographic','to_world':cam,
              'film':{'type':'hdrfilm','width':round(density*width),'height':round(density*height),
                      'pixel_format':'rgba','filter':{'type':'box'}},
              'sampler':{'type':'independent','sample_count':48}}
    with tempfile.TemporaryDirectory() as tmp:
        scene = mi.load_dict({'type':'scene','sensor':sensor,
            'integrator':{'type':'path','max_depth':3,'hide_emitters':False},
            'sun':{'type':'directional','direction':[.48,.65,-1],'irradiance':rgb([3.6,3.08,2.58])},
            'sky':{'type':'constant','radiance':rgb([.41,.49,.64])},**geometry(tmp)})
        result = np.array(mi.render(scene))
        # Render a direct coverage pass so windows emit light against a clear sky.
        scene_mask = mi.load_dict({'type':'scene','sensor':sensor,
            'integrator':{'type':'depth'}, **geometry(tmp)})
        depth = np.array(mi.render(scene_mask,spp=8))[:,:,0]
        result[:,:,3] = np.where(depth>48,1,depth/65)
        image = Image.fromarray(np.uint8(np.clip(result,0,1)**[.47,.47,.47,1]*255))
        OUTPUT.mkdir(parents=True, exist_ok=True)
        image.save(OUTPUT / f'starwars-{name}.webp','WEBP',lossless=True,method=4)
        print('PROFILE',name,image.size,round(.5+(min(ys)+max(ys))/(height*2),4),flush=True)


def main(names=None):
    mi.set_variant('scalar_rgb')
    models = {'town-center':hall,'tower':tower,'house':house,'mill':mill,'lumber-camp':lumber,
              'mine':mine,'barracks':barracks,'stable':stable,'foundry':foundry,'castle':castle}
    for name in names or models:
        bake(name,models[name])


if __name__ == '__main__':
    main(sys.argv[1:])
