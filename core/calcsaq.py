
import math



class Calcmetrics :
    def __init__(self, ll, laenge=None, zeit = None):    
        self.laenge = laenge
        self.ll = ll
        self.zeit = zeit

    
    def umwegfk(laenge, ll):
        return laenge/ll
    
    def ll_geschw(ll, zeit):
        return ll/zeit

class Saq:

    def rin08_ll_geschw(ll, ll_geschw):
        
        saq_a = 1 / (0.028512 * ll**-0.181173 + 0.001961) 
        saq_b = 1 / (0.045637 * ll**-0.181173 + -0.004775)  
        saq_c = 1 / (0.079677 * ll**-0.181173 + -0.019932)
        saq_d = 1 / (0.157040 * ll**-0.181173 + -0.057512)
        saq_e = 1 / (0.294952 * ll**-0.181173 + -0.125151)
        if ll_geschw >= saq_a:
            saq_stufe = 'A'
        if (ll_geschw < saq_a and ll_geschw >= saq_b):
            saq_stufe = 'B'
        if (ll_geschw < saq_b and ll_geschw >= saq_c):
            saq_stufe = 'C'
        if (ll_geschw < saq_c and ll_geschw >= saq_d):
            saq_stufe = 'D'
        if (ll_geschw < saq_d and ll_geschw >= saq_e):
            saq_stufe = 'E'
        if ll_geschw < saq_e:
            saq_stufe = 'F'
        
        return saq_stufe
    
    
    def rin08_umwegfactor(ll, umwegfk):
        
        saq_a = 10**(0.1085709+0.9792427*math.log(ll,10))/ll
        saq_b = 10**(0.2363187+0.9062102*math.log(ll,10))/ll 
        saq_c = 10**(0.3380869+0.8516627*math.log(ll,10))/ll
        saq_d = 10**(0.4219904+0.8095594*math.log(ll,10))/ll
        saq_e = 10**(0.4930602+0.7761512*math.log(ll,10))/ll

        if umwegfk <= saq_a:
            saq_stufe = 'A'
        if (umwegfk > saq_a and umwegfk <= saq_b):
            saq_stufe = 'B'
        if (umwegfk > saq_b and umwegfk <= saq_c):
            saq_stufe = 'C'
        if (umwegfk > saq_c and umwegfk <= saq_d):
            saq_stufe = 'D'
        if (umwegfk > saq_d and umwegfk <= saq_e):
            saq_stufe = 'E'
        if umwegfk > saq_e:
            saq_stufe = 'F'

        return saq_stufe
        
    def zeitbedarf_log(ll, ll_geschw, a, b):
        
        saq_a = a*(math.log(ll,10))+ (b+b/3)
        saq_b = a*(math.log(ll,10))+ b
        saq_c = a*(math.log(ll,10))+ (b-b/3)
        saq_d = a*(math.log(ll,10))+ (b-2*b/3)
        saq_e = a*(math.log(ll,10))+ (b-3*b/3)
        

        if ll_geschw >= saq_a:
            saq_stufe = 'A'
        if (ll_geschw < saq_a and ll_geschw >= saq_b):
            saq_stufe = 'B'
        if (ll_geschw < saq_b and ll_geschw >= saq_c):
            saq_stufe = 'C'
        if (ll_geschw < saq_c and ll_geschw >= saq_d):
            saq_stufe = 'D'
        if (ll_geschw < saq_d and ll_geschw >= saq_e):
            saq_stufe = 'E'
        if ll_geschw < saq_e:
            saq_stufe = 'F'
        
        return saq_stufe


        return saq_stufe
    
    def kuchhaeuser_ll_geschw(ll, ll_geschw, a, b, c):
        
        saq_a = a*ll**2+b*ll+(c+c/3)
        saq_b = a*ll**2+b*ll+c
        saq_c = a*ll**2+b*ll+(c-c/3)
        saq_d = a*ll**2+b*ll+(c-2*c/3)
        saq_e = a*ll**2+b*ll+(c-3*c/3)

        if ll_geschw >= saq_a:
            saq_stufe = 'A'
        if (ll_geschw < saq_a and ll_geschw >= saq_b):
            saq_stufe = 'B'
        if (ll_geschw < saq_b and ll_geschw >= saq_c):
            saq_stufe = 'C'
        if (ll_geschw < saq_c and ll_geschw >= saq_d):
            saq_stufe = 'D'
        if (ll_geschw < saq_d and ll_geschw >= saq_e):
            saq_stufe = 'E'
        if ll_geschw < saq_e:
            saq_stufe = 'F'
        
        return saq_stufe
    
    
    def kuchhaeuser_umwegfactor(ll, umwegfk,a_umweg, b_umweg):
        
        saq_a = 10**((a_umweg-a_umweg/3)+b_umweg*math.log(ll,10))/ll
        saq_b = 10**(a_umweg+b_umweg*math.log(ll,10))/ll
        saq_c = 10**((a_umweg+a_umweg/3)+b_umweg*math.log(ll,10))/ll
        saq_d = 10**((a_umweg+2*a_umweg/3)+b_umweg*math.log(ll,10))/ll
        saq_e = 10**((a_umweg+3*a_umweg/3)+b_umweg*math.log(ll,10))/ll

        if umwegfk <= saq_a:
            saq_stufe = 'A'
        if (umwegfk > saq_a and umwegfk <= saq_b):
            saq_stufe = 'B'
        if (umwegfk > saq_b and umwegfk <= saq_c):
            saq_stufe = 'C'
        if (umwegfk > saq_c and umwegfk <= saq_d):
            saq_stufe = 'D'
        if (umwegfk > saq_d and umwegfk <= saq_e):
            saq_stufe = 'E'
        if umwegfk > saq_e:
            saq_stufe = 'F'

        return saq_stufe
